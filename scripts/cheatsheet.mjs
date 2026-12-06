#!/usr/bin/env node
// Show a cheatsheet for a common command, fully offline with bundled content.
// Idea adapted from tldr-pages/tldr (content CC-BY-4.0, https://github.com/tldr-pages/tldr,
// 64k stars): concise command examples. The entries here are original summaries.
// Usage:
//   Run: cheatsheet.mjs COMMAND [--json]
//   Run: cheatsheet.mjs --list
const argv = process.argv.slice(2);

const SHEETS = {
  git: [
    ["git status", "Show modified and staged files"],
    ["git log --oneline -10", "Show the last 10 commits, compact"],
    ["git diff --staged", "Show staged changes before committing"],
    ["git checkout -b branch", "Create a new branch and switch to it"],
    ["git stash pop", "Restore the last stashed changes"],
  ],
  tar: [
    ["tar -czf file.tar.gz dir/", "Compress a directory into an archive"],
    ["tar -xzf file.tar.gz", "Extract an archive"],
    ["tar -tzf file.tar.gz", "List archive contents without extracting"],
  ],
  find: [
    ["find . -name '*.log'", "Find files by name"],
    ["find . -mtime -1", "Files modified in the last day"],
    ["find . -size +100M", "Files larger than 100 MB"],
  ],
  ffmpeg: [
    ["ffmpeg -i in.mp4 out.mp3", "Extract audio from a video"],
    ["ffmpeg -i in.mp4 -ss 10 -t 30 out.mp4", "Cut 30 seconds starting at second 10"],
    ["ffmpeg -i in.mov -vf scale=1280:-2 out.mp4", "Convert a video to 1280 width"],
  ],
  docker: [
    ["docker ps", "List running containers"],
    ["docker logs -f container", "Follow a container's logs"],
    ["docker system prune", "Remove unused containers and images"],
  ],
  grep: [
    ["grep -r text .", "Search for text in all files"],
    ["grep -c text file", "Count matching lines"],
    ["grep -v text file", "Lines that do not match"],
  ],
  curl: [
    ["curl -I url", "Show response headers only"],
    ["curl -o file url", "Download a file"],
    ["curl -X POST -d 'a=1' url", "Send a POST request with data"],
  ],
  chmod: [
    ["chmod +x script.sh", "Make a file executable"],
    ["chmod 644 file", "Read for everyone, write for owner"],
  ],
  rsync: [
    ["rsync -av dir/ copy/", "Sync a directory preserving permissions"],
    ["rsync -av --delete a/ b/", "Full sync, deleting extras"],
  ],
  ssh: [
    ["ssh user@host", "Connect to a server"],
    ["ssh -L 8080:localhost:80 user@host", "Local tunnel to a server port"],
  ],
  jq: [
    ["jq '.name' file.json", "Extract a field from JSON"],
    ["jq '.[] | .id' file.json", "A field from every list item"],
    ["jq -c . file.json", "Compact JSON to one line"],
  ],
  kill: [
    ["kill -9 PID", "Force-stop a process"],
    ["pkill -f name", "Stop processes by name"],
  ],
  du: [
    ["du -sh dir", "Directory size, compact"],
    ["du -h --max-depth=1 | sort -h", "Directory sizes, sorted"],
  ],
  systemctl: [
    ["systemctl status service", "Show a service's status"],
    ["systemctl restart service", "Restart a service"],
  ],
  npm: [
    ["npm install package", "Install a package"],
    ["npm run build", "Run the build script"],
    ["npm outdated", "List packages with updates"],
  ],
};

const cmd = argv.find((a) => !a.startsWith("--"));
if (argv.includes("--list") || !cmd) {
  console.log(`Available commands: ${Object.keys(SHEETS).join(", ")}`);
  process.exit(cmd ? 0 : 1);
}
const sheet = SHEETS[cmd];
if (!sheet) {
  console.error(`No cheatsheet for: ${cmd}`);
  process.exit(1);
}
if (argv.includes("--json")) {
  console.log(JSON.stringify({ command: cmd, entries: sheet.map(([command, desc]) => ({ command, desc })) }, null, 2));
  process.exit(0);
}
console.log(`## ${cmd} cheatsheet`);
for (const [command, desc] of sheet) console.log(`- \`${command}\` — ${desc}`);
