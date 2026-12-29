#!/bin/bash
# Double-click to play WorldSim. Closing this window stops the game.
cd "$(dirname "$0")" || exit 1
export PATH="$PWD/.tools/node/bin:$PATH"
address="http://localhost:5181"

show() { open -a "Google Chrome" "$address" 2>/dev/null || open "$address"; }
stop() { echo; echo "$1"; read -r -p "Press Return to close this window."; exit 1; }

# Already running in another window? Then only show it.
if curl -sf -o /dev/null --max-time 2 "$address/worlds"; then show; exit 0; fi

command -v node >/dev/null || stop "WorldSim needs Node.js, which should be in the .tools folder."
[ -d node_modules ] || npm ci || stop "The game's parts could not be downloaded."
echo "Getting WorldSim ready..."
npx vite build --logLevel error || stop "WorldSim could not be prepared. The message above says why."

(
  for _ in $(seq 40); do
    curl -sf -o /dev/null --max-time 1 "$address/" && { show; exit; }
    sleep 0.25
  done
) &
echo "WorldSim is running at $address. Close this window to stop it."
exec npx vite preview --logLevel error
