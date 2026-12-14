# Privateer Issue Check

A tiny static site that checks whether the issue you are about to open already
exists in `privateerproj/pvtr`, `privateerproj/privateer-sdk`,
`mindersec/minder`, `seebom-labs/BOMHort`, `gemaraproj/gemara`,
`ossf/wg-bear`, `ossf/oss-crs`, `gittuf/gittuf`, `darnitdevorg/darnit`,
`zarf-dev/zarf`, or across the whole `privateerproj` or `openssf` org.

Made by [@arnavsharma990](https://github.com/arnavsharma990).

## Run locally

There is no build step. Open `index.html` directly, or serve the folder:

```sh
python3 -m http.server 8000
```

Then visit <http://localhost:8000>.

## Deploy on Vercel

1. Push this repository to GitHub.
2. Go to <https://vercel.com/new> and import the repository.
3. Framework preset: **Other**. Leave the build command and output directory
   empty.
4. Click **Deploy**.

The site is fully static (`index.html`, `styles.css`, `app.js`), so no
configuration is needed.

## How it works

- Type an issue title in the left column (or a bare `#123` to look up one exact
  issue) and add an optional description on the right.
- The page searches GitHub for similar issues and ranks the results locally by
  text similarity.
- Open issues are marked green, closed ones gray, and the most similar result is
  called out as a possible duplicate.

Anonymous requests are rate limited by GitHub (10 searches per minute). Paste a
fine-grained personal access token with public read access under
"GitHub token (optional)" to raise the limit. The token is stored only in your
browser's `localStorage`.
