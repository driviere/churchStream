# ChurchStream website

The download site at https://churchstream-5f923.web.app (Firebase Hosting, project `churchstream-5f923`).
Everything served is in `public/`; `firebase.json` at the repository root points there.

- **App downloads** link to `github.com/driviere/churchStream/releases/latest/download/<file>`, so a new
  GitHub release shows up by itself. `app.js` reads the version and file sizes from the GitHub API.
- **The Adventist section** (`#adventist`) holds everything denominational: songbooks and the church logo.
- **Songbooks** link to the `.churchsongs` files at the root of `main`.
- **Church media** (inside that section) is written into `index.html` from `public/media/media.json` by `build-media.js`, which runs
  before every `firebase deploy`. To add media, put the file under
  `public/media/` and add an entry to a group's `items` (or a new group):

  ```json
  { "name": "Teal", "file": "logos/sda-logo-teal.png", "bg": "light", "hint": "optional label" }
  ```

  `bg: "dark"` shows the thumbnail on navy (for white artwork). Pictures get a preview; other files show their type.

## Deploy

```bash
firebase deploy --only hosting
```

Pushes that only change the website don't start the app build workflow.
