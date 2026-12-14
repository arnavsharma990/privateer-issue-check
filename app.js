/* Issue Check - vanilla JS, no build step. */
(() => {
  'use strict';

  const API = 'https://api.github.com';
  const REPO = 'privateerproj/pvtr';
  const TOKEN_KEY = 'privateer-issue-check-token';
  const SCOPE_KEY = 'privateer-issue-check-scope';

  const $ = (selector) => document.querySelector(selector);

  const els = {
    scope: $('#scope'),
    issue: $('#issueInput'),
    desc: $('#descInput'),
    check: $('#checkBtn'),
    clear: $('#clearBtn'),
    status: $('#status'),
    results: $('#results'),
    token: $('#tokenInput'),
    tokenSave: $('#tokenSave'),
    tokenClear: $('#tokenClear'),
  };

  let token = readStore(TOKEN_KEY);
  let controller = null;
  let debounceTimer = 0;
  let rateLimitedUntil = 0;
  const cache = new Map();

  // ---------------------------------------------------------------- storage

  function readStore(key) {
    try {
      return localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  }

  function writeStore(key, value) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch {
      /* storage can be unavailable - the page still works */
    }
  }

  // ------------------------------------------------------------- DOM helper

  function h(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2), value);
      } else node.setAttribute(key, value);
    }
    for (const child of children.flat(Infinity)) {
      if (child == null || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  // --------------------------------------------------------------- matching

  const STOPWORDS = new Set(
    (
      'a an the and or but if then else when while for to of in on at by with from as is are ' +
      'was were be been being it its this that these those i you we they he she them our your ' +
      'their not no do does did done can could should would will just about into over after ' +
      'before under again further once here there all any both each few more most other some ' +
      'such only own same so than too very don now use used using'
    ).split(' ')
  );

  function tokenize(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((term) => term.length > 2 && !STOPWORDS.has(term) && !/^\d+$/.test(term));
  }

  function vector(title, body = '') {
    const vec = new Map();
    const add = (tokens, weight) => {
      for (const term of tokens) vec.set(term, (vec.get(term) || 0) + weight);
    };
    add(tokenize(title), 3);
    add(tokenize(body), 1);
    return vec;
  }

  function cosine(a, b) {
    if (!a.size || !b.size) return 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (const [term, weight] of a) {
      normA += weight * weight;
      if (b.has(term)) dot += weight * b.get(term);
    }
    for (const weight of b.values()) normB += weight * weight;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
  }

  function similarity(issue, desc, item) {
    const titleScore = cosine(vector(issue || desc), vector(item.title));
    const fullScore = cosine(vector(issue, desc), vector(item.title, item.body || ''));
    return Math.max(0, Math.min(1, 0.7 * titleScore + 0.3 * fullScore));
  }

  // ------------------------------------------------------------ GitHub API

  class RateLimitError extends Error {}

  function apiHeaders() {
    const headers = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  }

  async function gh(path, signal) {
    const res = await fetch(`${API}${path}`, { headers: apiHeaders(), signal });
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* empty or non-JSON body */
    }

    if (!res.ok) {
      const remaining = res.headers.get('x-ratelimit-remaining');
      const reset = Number(res.headers.get('x-ratelimit-reset') || 0) * 1000;
      const message = String(data?.message || '');
      if (
        (res.status === 403 || res.status === 429) &&
        (remaining === '0' || /rate limit/i.test(message))
      ) {
        rateLimitedUntil = reset > Date.now() ? reset : Date.now() + 60_000;
        throw new RateLimitError('GitHub rate limit reached');
      }
      throw new Error(message || `GitHub returned ${res.status}`);
    }
    return data;
  }

  function queryTerms(issue, desc) {
    const titleTerms = [...new Set(tokenize(issue))];
    if (titleTerms.length) return titleTerms.slice(0, 4);
    return [...new Set(tokenize(desc))].slice(0, 4);
  }

  async function searchIssues(scope, terms, signal) {
    const attempts = [];
    for (const size of [3, 2, 1]) {
      if (terms.length >= size) attempts.push(terms.slice(0, size));
    }

    for (const attempt of attempts) {
      const key = `${scope} ${attempt.join(' ')}`;
      let items = cache.get(key);
      if (!items) {
        const q = `${scope} is:issue ${attempt.join(' ')}`;
        const data = await gh(
          `/search/issues?q=${encodeURIComponent(q)}&per_page=30`,
          signal
        );
        items = data.items || [];
        cache.set(key, items);
        if (cache.size > 60) cache.delete(cache.keys().next().value);
      }
      if (items.length) return items;
    }
    return [];
  }

  async function getIssue(number, signal) {
    const repo = selectedRepo();
    const key = `issue:${repo}#${number}`;
    if (cache.has(key)) return cache.get(key);
    try {
      const item = await gh(`/repos/${repo}/issues/${number}`, signal);
      cache.set(key, item);
      return item;
    } catch (error) {
      if (error instanceof RateLimitError) throw error;
      if (error.message === 'Not Found') {
        throw new Error(`No issue #${number} in ${repo}.`);
      }
      throw error;
    }
  }

  function selectedRepo() {
    const scope = els.scope.value;
    return scope.startsWith('repo:') ? scope.slice('repo:'.length) : REPO;
  }

  // -------------------------------------------------------------- rendering

  function repoOf(item) {
    const parts = String(item.repository_url || '').split('/');
    return parts.length >= 2 ? `${parts.at(-2)}/${parts.at(-1)}` : REPO;
  }

  function safeUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' && parsed.hostname === 'github.com'
        ? parsed.href
        : '#';
    } catch {
      return '#';
    }
  }

  function relativeTime(iso) {
    const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
    if (!Number.isFinite(seconds) || seconds < 60) return 'just now';
    const units = [
      ['y', 31_536_000],
      ['mo', 2_592_000],
      ['d', 86_400],
      ['h', 3_600],
      ['m', 60],
    ];
    for (const [unit, size] of units) {
      if (seconds >= size) return `${Math.floor(seconds / size)}${unit} ago`;
    }
    return 'just now';
  }

  function truncate(text, max) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
  }

  function statePill(state, isPr) {
    return h(
      'span',
      { class: `pill pill--${state}` },
      h('span', { class: 'pill-dot', 'aria-hidden': 'true' }),
      state === 'open' ? 'Open' : 'Closed',
      isPr ? ' · PR' : ''
    );
  }

  function issueCard({ item, score = null, snippet = false }) {
    const isPr = Boolean(item.pull_request);
    return h(
      'article',
      { class: 'card' },
      h(
        'div',
        { class: 'card-head' },
        statePill(item.state, isPr),
        h('span', { class: 'card-repo', text: repoOf(item) }),
        h('span', { class: 'card-num', text: `#${item.number}` }),
        h('span', {
          class: 'card-score',
          text:
            score == null
              ? item.state === 'open'
                ? 'currently open'
                : 'closed'
              : `${Math.round(score * 100)}% match`,
        })
      ),
      h(
        'h3',
        { class: 'card-title' },
        h(
          'a',
          { href: safeUrl(item.html_url), target: '_blank', rel: 'noopener noreferrer' },
          item.title
        )
      ),
      item.labels?.length
        ? h(
            'div',
            { class: 'labels' },
            item.labels
              .slice(0, 8)
              .map((label) => h('span', { class: 'label', text: label.name }))
          )
        : null,
      snippet && item.body
        ? h('p', { class: 'card-snippet', text: truncate(item.body, 240) })
        : null,
      h('div', {
        class: 'card-meta',
        text: `Updated ${relativeTime(item.updated_at)} · ${
          item.user?.login ? `@${item.user.login}` : 'unknown'
        }`,
      })
    );
  }

  function verdict(kind, headline, sub) {
    return h(
      'div',
      { class: `verdict verdict--${kind}` },
      h('span', { class: 'verdict-mark', 'aria-hidden': 'true' }),
      h(
        'div',
        { class: 'verdict-text' },
        h('strong', { text: headline }),
        sub ? h('span', { text: sub }) : null
      )
    );
  }

  function setStatus(text, tone = '') {
    els.status.textContent = text;
    els.status.dataset.tone = tone;
  }

  function resetResults() {
    els.results.replaceChildren();
    els.results.removeAttribute('aria-busy');
    setStatus('Type an issue to check it against GitHub.');
  }

  function rateLimitMessage() {
    const seconds = Math.max(1, Math.ceil((rateLimitedUntil - Date.now()) / 1000));
    return token
      ? `GitHub rate limit reached. Retry in ${seconds}s.`
      : `GitHub rate limit reached. Add a token below or retry in ${seconds}s.`;
  }

  // ------------------------------------------------------------------ flow

  async function runCheck() {
    clearTimeout(debounceTimer);
    const issue = els.issue.value.trim();
    const desc = els.desc.value.trim();
    if (!issue && !desc) return;

    if (rateLimitedUntil > Date.now()) {
      setStatus(rateLimitMessage(), 'warn');
      return;
    }

    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;

    els.results.replaceChildren();
    els.results.setAttribute('aria-busy', 'true');

    try {
      if (/^#?\d+$/.test(issue)) {
        const number = Number(issue.replace('#', ''));
        setStatus(`Looking up #${number} in ${selectedRepo()}…`);
        const item = await getIssue(number, signal);
        if (signal.aborted) return;
        renderExact(item);
      } else {
        const scope = els.scope.value;
        const terms = queryTerms(issue, desc);
        if (!terms.length) {
          setStatus('Add a few more words so there is something to match.', 'warn');
          return;
        }
        setStatus('Checking GitHub…');
        const items = await searchIssues(scope, terms, signal);
        if (signal.aborted) return;
        renderSearch(items, issue, desc, scope);
      }
    } catch (error) {
      if (error.name === 'AbortError' || signal.aborted) return;
      if (error instanceof RateLimitError) {
        setStatus(rateLimitMessage(), 'warn');
        return;
      }
      setStatus(error.message || 'Something went wrong talking to GitHub.', 'error');
    } finally {
      if (!signal.aborted) els.results.removeAttribute('aria-busy');
    }
  }

  function renderExact(item) {
    const isPr = Boolean(item.pull_request);
    const isOpen = item.state === 'open';
    els.results.append(
      verdict(
        isOpen ? 'open' : 'closed',
        `${isPr ? 'Pull request' : 'Issue'} #${item.number} is ${item.state}`,
        isOpen
          ? 'It is already open - comment on it instead of opening a new one.'
          : 'It is closed - reference it, or reopen it if it is still relevant.'
      ),
      issueCard({ item, snippet: true })
    );
    setStatus(`Found ${isPr ? 'a pull request' : 'an issue'} in ${repoOf(item)}.`);
  }

  function renderSearch(items, issue, desc, scope) {
    const ranked = items
      .map((item) => ({ item, score: similarity(issue, desc, item) }))
      .sort(
        (a, b) =>
          b.score - a.score ||
          (a.item.state === 'open' ? 0 : 1) - (b.item.state === 'open' ? 0 : 1)
      );

    const top = ranked[0]?.score ?? 0;
    const openCount = items.filter((item) => item.state === 'open').length;
    const scopeLabel = scope.startsWith('repo:') ? scope.slice('repo:'.length) : 'privateerproj';

    if (top < 0.18) {
      els.results.append(
        verdict(
          'new',
          'No matching issue found',
          `Nothing similar in ${scopeLabel}. It looks like a new issue.`
        )
      );
      setStatus(
        items.length
          ? `GitHub returned ${items.length} loosely related issues.`
          : 'No related issues on GitHub.'
      );
      return;
    }

    const shown = ranked.filter((entry) => entry.score >= 0.12).slice(0, 8);
    const best = shown[0];
    const isDuplicate = best.score >= 0.3;

    els.results.append(
      verdict(
        best.item.state === 'open' ? 'open' : isDuplicate ? 'closed' : 'related',
        isDuplicate
          ? `Possible duplicate: #${best.item.number} is ${best.item.state}`
          : `Maybe related: #${best.item.number} is ${best.item.state}`,
        `${Math.round(best.score * 100)}% similar - "${best.item.title}"`
      ),
      ...shown.map((entry) => issueCard(entry))
    );

    setStatus(
      `${items.length} related result${items.length === 1 ? '' : 's'} · ${openCount} open · ${
        items.length - openCount
      } closed`
    );
  }

  // ---------------------------------------------------------------- wiring

  function schedule() {
    clearTimeout(debounceTimer);
    const issue = els.issue.value.trim();
    const desc = els.desc.value.trim();

    if (!issue && !desc) {
      resetResults();
      return;
    }
    if (rateLimitedUntil > Date.now()) {
      setStatus(rateLimitMessage(), 'warn');
      return;
    }
    if (/^#?\d+$/.test(issue)) {
      debounceTimer = setTimeout(runCheck, 200);
      return;
    }
    if (issue.length < 3 && !(issue.length === 0 && desc.length >= 12)) {
      els.results.replaceChildren();
      setStatus('Keep typing to check for duplicates.');
      return;
    }
    debounceTimer = setTimeout(runCheck, 800);
  }

  els.issue.addEventListener('input', schedule);
  els.desc.addEventListener('input', schedule);

  els.scope.addEventListener('change', () => {
    writeStore(SCOPE_KEY, els.scope.value);
    if (els.issue.value.trim() || els.desc.value.trim()) schedule();
  });

  els.check.addEventListener('click', runCheck);

  els.clear.addEventListener('click', () => {
    els.issue.value = '';
    els.desc.value = '';
    els.issue.focus();
    resetResults();
  });

  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      runCheck();
    }
  });

  els.token.value = token;

  els.tokenSave.addEventListener('click', () => {
    token = els.token.value.trim();
    writeStore(TOKEN_KEY, token);
    rateLimitedUntil = 0;
    setStatus(token ? 'Token saved in this browser.' : 'Token removed.');
  });

  els.tokenClear.addEventListener('click', () => {
    token = '';
    els.token.value = '';
    writeStore(TOKEN_KEY, '');
    rateLimitedUntil = 0;
    setStatus('Token removed.');
  });

  const savedScope = readStore(SCOPE_KEY);
  if (savedScope && [...els.scope.options].some((option) => option.value === savedScope)) {
    els.scope.value = savedScope;
  }
})();
