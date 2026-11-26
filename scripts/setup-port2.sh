#!/usr/bin/env bash
# Kept so earlier instructions still work: the whole setup now lives in install.sh (idempotent, safe to re-run).
#   sudo bash scripts/setup-port2.sh [--compositor]   ==   scripts/install.sh [--compositor]
exec bash "$(dirname "${BASH_SOURCE[0]}")/install.sh" "$@"
