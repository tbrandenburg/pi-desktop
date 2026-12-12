# Project website

A dependency-free static landing page for GitHub Pages. It is not a browser
version of the Electron app and does not use any agent credentials or backend.
The actual packaged screenshot and icon are reused from the repository assets;
the Live UI mockups are shared with the README demo from PR #354.

## Preview locally

From the repository root:

```sh
bash website/build.sh /tmp/pi-desktop-site
python3 -m http.server 8000 --directory /tmp/pi-desktop-site
```

Open http://localhost:8000. The output directory must be new or empty.
The site uses only relative asset paths, so it works under the project Pages
prefix as well as a local server.

## Publish

In the repository's **Settings → Pages**, choose **GitHub Actions** as the
source. After this PR is merged, the Pages workflow publishes on main pushes
or a manual run from main. It uploads only the explicitly staged website
files, screenshot, icon and illustrative demo assets. The intended URL is
https://tbrandenburg.github.io/pi-desktop/.

The workflow validates staged assets on pull requests but never deploys PR
code. Keep the content aligned with the README and release notes; the Live UI
development-preview wording must be updated once release availability is
verified. The website adds no Electron or npm runtime dependencies.

## Checks

```sh
bash website/build.sh /tmp/pi-desktop-site
node --check /tmp/pi-desktop-site/demo.js
python3 website/check.py /tmp/pi-desktop-site
```

Use a fresh output directory for each build. These checks cover static asset
references and JavaScript syntax; manually check scenario navigation, prompt
draft insertion, keyboard focus and desktop/mobile rendering in a browser.
