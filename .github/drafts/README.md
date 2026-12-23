# GitHub flow drafts

These files are **drafts only**. Nothing in this folder runs automatically: GitHub only reads workflows from `.github/workflows/`.

The current drafts cover validation and publishing:

| Draft | Trigger | What it is meant to do |
| --- | --- | --- |
| `workflows/01-validate.yml` | Pull requests touching site/i18n code, manual | Install, validate the DB catalog + i18n, type-check and build. |
| `workflows/04-publish.yml` | Push to `main`, manual | Validate, type-check, build and (once enabled) deploy to bunny.net with the `astro-adapter-bunny` deploy action. |

The catalog lives in the **bunny.net Database**. Suggestions from the public form are stored in the `suggestions` table and reviewed manually in the local admin Studio (`admin/`, `/suggestions`). The former issue-based intake/update/refresh/cleanup bots and their workflow/issue-form drafts were removed.

## Promotion

1. Copy `workflows/*.yml` to `.github/workflows/`.
2. Add repository/environment secrets `BUNNYNET_API_KEY`, `BUNNY_DATABASE_URL`, `BUNNY_DATABASE_AUTH_TOKEN`, `BUNNY_DATABASE_WRITE_AUTH_TOKEN` and variables `PUBLIC_OPERATOR_NAME`, `PUBLIC_OPERATOR_ADDRESS`, `PUBLIC_CONTACT_EMAIL`, `PUBLIC_IMAGE_CDN_BASE` as needed for deployment.
3. Set `BUNNYNET_DEPLOY_ENABLED=true` only after verifying the account.
