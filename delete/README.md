# Delete folder

The actual dead files are in here, keeping their original paths:

- `delete/scripts/…` — 157 unreferenced overnight scripts
- `delete/database/migrations/…` — 323 overnight migrations dated 20261226

Nothing live references the scripts; the migrations are historical
records of tables nothing reads any more. `dead-files.txt` lists the
480 original paths.

## Removing them for good (one commit, on your PC)

Muse's GitHub push tool can add/change files in one commit but cannot
delete or rename, so the original copies still exist in the repo at
their old paths until a local git removes them. Deleting this folder
on GitHub alone would only remove these copies.

From the repo root in PowerShell, after pulling:

    git rm --pathspec-from-file=delete/dead-files.txt
    git rm -r delete
    git add -A
    git status --short
    git commit -m "Remove dead overnight files"
    git push

Check `git status` before committing: it should show deletions only.
That is one commit and one deploy, and afterwards this folder and the
480 originals are gone together.
