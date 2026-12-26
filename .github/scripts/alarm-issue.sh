#!/usr/bin/env bash
# alarm-issue.sh open  <title> <body>      keep one open issue with this title, its body the latest
# alarm-issue.sh close <title> <comment>   close it, when there is one
#
# Needs GH_TOKEN with `issues: write` and GH_REPO. The workflows that watch
# something share it, so that a problem is one issue and not one per run.
set -euo pipefail

action="$1" title="$2" text="$3"

# Only issues a workflow opened: anybody can open one with the same title.
# `gh issue list --author app/github-actions` finds none of them, although that
# is the very login it prints, so ask for the author and compare here.
numbers="$(gh issue list --state open --limit 1000 --json number,title,author |
  jq -r --arg title "$title" '[.[] | select(.title == $title and .author.login == "app/github-actions") | .number] | sort | .[]')"

case "$action" in
  open)
    if [ -z "$numbers" ]; then
      gh issue create --title "$title" --body "$text"
    else
      # An edit mails nobody, so a long outage does not bury the alarm.
      gh api --silent --method PATCH "repos/$GH_REPO/issues/$(head -n 1 <<<"$numbers")" -f body="$text"
    fi
    ;;
  close)
    for number in $numbers; do
      gh issue close "$number" --comment "$text"
    done
    ;;
  *)
    echo "Usage: alarm-issue.sh open|close <title> <text>" >&2
    exit 2
    ;;
esac
