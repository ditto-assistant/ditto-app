# PR Command

Create a new branch, commit changes, push, and open a pull request.

## Arguments

- `$ARGUMENTS` - Optional: branch name (defaults to auto-generated from changes)

## Instructions

1. **Check for changes**: Run `git status` and `git diff --stat` to see what files have changed. If no changes exist, inform the user and stop.

2. **Create branch**:
   - If `$ARGUMENTS` is provided, use it as the branch name
   - Otherwise, analyze the changes and create a descriptive branch name (e.g., `feat/add-user-validation`, `fix/null-pointer-error`)
   - Run `git checkout -b <branch-name>`

3. **Stage and commit**:
   - Run `git log --oneline -5` to see recent commit message style
   - Stage the changed files with `git add <specific-files>` (avoid `git add -A` or `git add .`)
   - Write a clear commit message following the repo's conventions
   - Include `Co-Authored-By: Claude Opus 4.5 <noreply@anthropic.com>` at the end

4. **Push to remote**:
   - Run `git push -u origin <branch-name>`

5. **Create PR**:
   - Use `gh pr create` with:
     - A concise title (under 70 characters)
     - A body with:
       - `## Summary` - bullet points of changes
       - `## Test plan` - checklist of testing steps
       - Footer: `🤖 Generated with [Claude Code](https://claude.ai/code)`

6. **Return the PR URL** to the user.

## Example Usage

```
/pr
/pr feat/add-logging
```
