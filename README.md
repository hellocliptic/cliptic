# Cliptic: app + Train server, GitHub + Render only

public/ = the app. server.js = serves the app and the training API (no dependencies).

Render environment variables:
- ADMIN_EMAIL, ADMIN_PASSWORD  your admin login (choose a NEW password)
- SESSION_SECRET               any random 32+ characters
- GITHUB_REPO                  yourname/cliptic-data  (a separate PRIVATE repo, used only to store frames)
- GITHUB_TOKEN                 fine-grained token with Contents: read & write on that one repo

/health says "github" when permanent storage works.
