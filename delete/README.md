# Delete folder

These are the dead files: 157 unreferenced overnight scripts and 323
overnight migrations dated 20261226. Nothing live references the
scripts; the migrations are historical records of tables nothing
reads any more.

Why a folder: the GitHub tool Muse pushes with can only delete one
file per commit, so deleting these directly would be about 480
commits. Locally, git can do it in one.

## One-commit removal (Windows PowerShell, from the repo root)

Pull first, then run:

    powershell -ExecutionPolicy Bypass -File delete\remove-dead-files.ps1

The script moves every file in dead-files.txt into delete\files\,
then deletes the whole delete folder (list, script and moved files
together). Then:

    git add -A
    git status --short
    git commit -m "Remove dead overnight files"
    git push

That is one commit with only deletions. Check git status before
committing: it should show deleted files only, nothing modified.
