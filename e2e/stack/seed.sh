#!/usr/bin/env bash
# Seed E2E (requer a stack no ar): admin + supabase/seed.sql + usuário demo.
set -euo pipefail
node "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/seed.mjs"
