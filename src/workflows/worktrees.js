import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function git(repoDir, args) {
  const result = spawnSync('git', args, { cwd: repoDir, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || `git ${args.join(' ')} failed`).trim());
  }
  return (result.stdout || '').trim();
}

export function isDirty(repoDir) {
  return Boolean(git(repoDir, ['status', '--porcelain']));
}

export function createRoleWorktrees({ repoDir, workflowId, roles, allowDirty = false }) {
  if (!fs.existsSync(path.join(repoDir, '.git')) && !fs.existsSync(repoDir)) {
    throw new Error(`Not a git repository: ${repoDir}`);
  }
  git(repoDir, ['rev-parse', '--is-inside-work-tree']);
  if (!allowDirty && isDirty(repoDir)) {
    throw new Error('Refusing to create worktrees on a dirty tree; commit the changes or pass allowDirty.');
  }
  const writers = Object.entries(roles || {}).filter(([, role]) => !role.readOnly && (role.owns || []).length);
  const stamp = Date.now().toString(36);
  const created = [];
  try {
    for (const [name] of writers) {
      const dest = path.join(repoDir, '.infaix', 'worktrees', `${workflowId}-${name}`);
      const branch = `infaix/${workflowId}-${name}-${stamp}`;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      git(repoDir, ['worktree', 'add', '-b', branch, dest]);
      created.push({ role: name, path: dest, branch });
    }
  } catch (err) {
    // Callers only record a full result, so undo the partial one.
    removeRoleWorktrees({ repoDir, worktrees: created });
    throw err;
  }
  return created;
}

export function removeRoleWorktrees({ repoDir, worktrees }) {
  const kept = [];
  for (const tree of worktrees || []) {
    try {
      // No --force and no -D: uncommitted files and unmerged commits are agent work.
      if (tree.path && fs.existsSync(tree.path)) git(repoDir, ['worktree', 'remove', tree.path]);
      if (tree.branch && git(repoDir, ['branch', '--list', tree.branch])) git(repoDir, ['branch', '-d', tree.branch]);
    } catch (err) {
      kept.push({ ...tree, reason: String(err.message).split('\n')[0] });
    }
  }
  const root = path.join(repoDir, '.infaix', 'worktrees');
  if (fs.existsSync(root) && fs.readdirSync(root).length === 0) fs.rmSync(root, { recursive: true, force: true });
  return { removed: (worktrees || []).length - kept.length, kept };
}
