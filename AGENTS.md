# Repository Guidance

Read `README.md` and the relevant API, architecture, deployment, or user
documentation before making changes. Treat current source code as authoritative
when older documentation conflicts with it.

## Development workflow

1. Inspect the repository, git status, build files, source code, and tests.
2. Work only on the task explicitly requested by the project owner. Avoid a
   full rewrite.
3. Preserve C++17 and the HTML/CSS/vanilla JavaScript frontend unless the owner
   approves a stack change.
4. Make small, reviewable changes. Build and test after each logical change.
5. Never delete user data, overwrite the only copy of data, or perform
   irreversible migrations without explicit approval and a backup/rollback
   plan.
6. Never expose secrets, passwords, tokens, private ballot data, or personally
   identifying data in logs, screenshots, examples, or documentation.
7. Do not invent cryptography. Use maintained libraries and established,
   reviewed protocols. Explain gaps when the requested privacy property cannot
   be responsibly implemented.
8. Do not claim production election readiness, anonymity, end-to-end
   verifiability, certification, or bias-free operation without evidence and
   independent review.
9. Do not copy proprietary code, branding, layouts, images, or other protected
   expression from reference products.

## Reporting

At completion, summarize the implementation, files changed, actual build and
test results, security/privacy implications, known gaps, and a recommended
next task. Keep project status and operational limitations in maintained
project documentation; do not add generated progress logs unless the project
owner explicitly requests one.
