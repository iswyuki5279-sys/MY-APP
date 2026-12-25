#!/bin/sh
# ACCESS LAB の全試験を同時に走らせる（SPEC §6）
cd "$(dirname "$0")" || exit 1
r=0; for a in 'engine.test.js' 'access.test.js' 'content.test.js lesson' 'content.test.js 1' 'content.test.js 2' 'content.test.js 3'; do node $a & p="$p $!"; done
for q in $p; do wait "$q" || r=1; done; exit $r
