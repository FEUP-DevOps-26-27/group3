#!/usr/bin/env bash
# Runs one scenario, or all of them: run.sh <name> | all
dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
all='end-to-end access payment-problems last-ticket event-cancelled broker-down events-down database-down trace'
usage() {
  echo 'Usage: run.sh <scenario> | all'
  for name in seed $all; do printf '  %-18s %s\n' "$name" "$(sed -n '2s/^# //p' "$dir/$name.sh")"; done
}
case " seed $all " in
  *" ${1:-} "*) [[ -n ${1:-} ]] && exec "$dir/$1.sh" ;;
esac
[[ ${1:-} == all ]] || {
  usage
  exit 2
}
failed=''
for name in $all; do
  printf '\n######## %s\n' "$name"
  "$dir/$name.sh" || failed="$failed $name"
done
[[ -z $failed ]] || {
  echo "Failed:$failed"
  exit 1
}
echo 'All scenarios passed.'
