# Shortcuts for the npm scripts, and for setting up companies and their people from the command line.
# Run `make` (or `make help`) for the list. The npm scripts stay the source of truth; this file only wraps them.
#
# Variables are passed to the commands through the environment and quoted there, so names with spaces work:
#   make pm COMPANY=cognecto NAME="Priya Menon" EMAIL=priya@cognecto.in PHONE="98111 00002" PROJECTS="TOWER-A TOWER-B"
# A recipe reads a value someone typed only as "$$VAR" (the shell's quoted variable), never as $(VAR), which make
# would paste into the shell text, where quotes, $ or ; in the value would run as shell.
# Make itself still expands $( ) in values given on its command line; give a value with a $ in the environment
# instead (NAME='...' make pm ...), where make leaves it as it is.
#
# Everything runs against the same database as the API: the repo-root .env (Supabase) when it exists, else local.

SHELL := /bin/sh
.DEFAULT_GOAL := help

export CODE NAME ADMIN_NAME ADMIN_EMAIL ADMIN_PHONE COMPANY ROLE EMAIL PHONE PROJECTS PM_PHONE SITE_PHONE

COMPANY_USAGE = Usage: make $@ CODE=<code> NAME="<company>" ADMIN_NAME="<name>" ADMIN_EMAIL=<email> ADMIN_PHONE=<phone>
USER_USAGE = Usage: make $@ COMPANY=<code> NAME="<name>" EMAIL=<email> PHONE=<phone> [PROJECTS="<project code> ..."]

# $(call require,VARS,usage): stops with a clear message when one of VARS is missing or empty.
require = $(foreach v,$(1),$(if $(strip $($(v))),,$(error $(v) is missing. $(2))))

# $(create_user): adds a person with the role in ROLE (exported, set by make user ROLE=... or by the target). Only
# admins get a password, so ADMIN_PASSWORD is dropped for every other role rather than refused.
define create_user
	$(call require,COMPANY NAME EMAIL PHONE,$(USER_USAGE))
	@set -e; set --; for p in $$PROJECTS; do set -- "$$@" --project "$$p"; done; \
	if [ "$$ROLE" != admin ]; then unset ADMIN_PASSWORD; fi; \
	npm run --silent user:create -- --company "$$COMPANY" --role "$$ROLE" --name "$$NAME" --email "$$EMAIL" --phone "$$PHONE" "$$@"
endef

.PHONY: help up install migrate seed dev test e2e check company test-company delete-company user admin pm site-engineer supervisor tester-setup

help:
	@echo "Cognecto PMIS - make targets"
	@echo ""
	@echo "Development"
	@echo "  make up              Start Postgres, the local S3 storage and Mailpit (docker compose up -d)"
	@echo "  make install         Install all workspaces (npm install)"
	@echo "  make migrate         Apply migrations (npm run db:migrate)"
	@echo "  make seed            Load the demo data (npm run db:seed)"
	@echo "  make dev             Start the API (port 3101) and the web app (port 5180)"
	@echo "  make test            Unit and API tests (npm test)"
	@echo "  make e2e             Playwright end-to-end tests (npm run e2e)"
	@echo "  make check           Lint, typecheck and tests; must pass before any commit"
	@echo ""
	@echo "Companies"
	@echo '  make company CODE=<code> NAME="<company>" ADMIN_NAME="<name>" ADMIN_EMAIL=<email> ADMIN_PHONE=<phone>'
	@echo "                       A customer company with its first admin"
	@echo "  make test-company ...  The same, marked as a test company (every user sees the Help module)"
	@echo "  make tester-setup CODE=<code> [NAME=\"<company>\"] [ADMIN_PHONE=<phone> PM_PHONE=<phone> SITE_PHONE=<phone>]"
	@echo "                       A test company with a dummy admin, project manager and site engineer."
	@echo "                       On the local database the phones are made up from CODE unless given. On any other"
	@echo "                       database the three phones must be given: a made-up number may be a stranger's, who"
	@echo "                       would get the sign-in codes by SMS."
	@echo "  make delete-company CODE=<code>"
	@echo "                       Deletes a company and everything it owns: projects, people, jobs and stored files."
	@echo "                       Shows what it holds and asks for the code again. Cannot be undone."
	@echo ""
	@echo "People (in an existing company)"
	@echo '  make admin COMPANY=<code> NAME="<name>" EMAIL=<email> PHONE=<phone>'
	@echo '  make pm            ... [PROJECTS="<project code> ..."]   A project manager'
	@echo '  make site-engineer ... [PROJECTS="<project code> ..."]   A site engineer (make supervisor is the same)'
	@echo '  make user ROLE=<role key> ...                            Any role of the company'
	@echo ""
	@echo "Admins sign in by phone; ADMIN_PASSWORD (at least 8 characters) in the environment also gives them a password."
	@echo "Everything runs against the repo-root .env database when it exists, else the local one."

# ---------- Development ----------

up:
	docker compose up -d

install:
	npm install

migrate:
	npm run db:migrate

seed:
	npm run db:seed

dev:
	npm run dev

test:
	npm test

e2e:
	npm run e2e

check:
	npm run check

# ---------- Companies ----------

company:
	$(call require,CODE NAME ADMIN_NAME ADMIN_EMAIL ADMIN_PHONE,$(COMPANY_USAGE))
	@npm run --silent tenant:create -- --code "$$CODE" --name "$$NAME" --admin-name "$$ADMIN_NAME" --admin-email "$$ADMIN_EMAIL" --admin-phone "$$ADMIN_PHONE"

test-company:
	$(call require,CODE NAME ADMIN_NAME ADMIN_EMAIL ADMIN_PHONE,$(COMPANY_USAGE))
	@npm run --silent tenant:create -- --code "$$CODE" --name "$$NAME" --admin-name "$$ADMIN_NAME" --admin-email "$$ADMIN_EMAIL" --admin-phone "$$ADMIN_PHONE" --test

# Deletes the company and everything it owns, after showing what it holds and asking for its code to be typed again.
delete-company:
	$(call require,CODE,Usage: make delete-company CODE=<code>)
	@npm run --silent tenant:delete -- --code "$$CODE"

# One test company with one person per system role. On the local database their phones are made-up Indian mobiles
# derived from CODE (9, six digits from a checksum of CODE, then 001, 002 and 003), so the same CODE always gives the
# same numbers, unless ADMIN_PHONE, PM_PHONE and SITE_PHONE are given. Made-up numbers may belong to strangers, who
# would get the sign-in codes by SMS, so on any other database the three phones must be given, and the run stops
# before it writes anything when they are not.
tester-setup:
	$(call require,CODE,Usage: make tester-setup CODE=<code> [NAME="<company>"] [ADMIN_PHONE=<phone> PM_PHONE=<phone> SITE_PHONE=<phone>])
	@set -e; \
	npm run --silent build -w @pmis/shared; \
	if [ -n "$$ADMIN_PHONE$$PM_PHONE$$SITE_PHONE" ]; then \
	  if [ -z "$$ADMIN_PHONE" ] || [ -z "$$PM_PHONE" ] || [ -z "$$SITE_PHONE" ]; then \
	    echo "Give all three phones, ADMIN_PHONE, PM_PHONE and SITE_PHONE, or (on the local database only) none of them." >&2; exit 1; \
	  fi; \
	  admin_phone="$$ADMIN_PHONE"; pm_phone="$$PM_PHONE"; site_phone="$$SITE_PHONE"; \
	else \
	  if ! where=$$(npm run --silent db:is-local -w @pmis/api); then \
	    echo "The database is $$where, not the local one. Its API may send sign-in codes by real SMS, and made-up" >&2; \
	    echo "phone numbers may be strangers'. Give the testers' own phones: ADMIN_PHONE=<phone> PM_PHONE=<phone> SITE_PHONE=<phone>." >&2; \
	    exit 1; \
	  fi; \
	  base=$$(printf '%s' "$$CODE" | cksum | awk '{ printf "+919%06d", $$1 % 1000000 }'); \
	  admin_phone="$${base}001"; pm_phone="$${base}002"; site_phone="$${base}003"; \
	fi; \
	company="$${NAME:-Test company $$CODE}"; \
	domain=$$(printf '%s' "$$CODE" | tr 'A-Z' 'a-z').test; \
	echo "== Test company and its admin"; \
	npm run --silent tenant:create -w @pmis/api -- --code "$$CODE" --name "$$company" \
	  --admin-name "$$CODE Admin" --admin-email "admin@$$domain" --admin-phone "$$admin_phone" --test; \
	echo "== Project manager"; \
	env -u ADMIN_PASSWORD npm run --silent user:create -w @pmis/api -- --company "$$CODE" --role project_manager \
	  --name "$$CODE Project Manager" --email "pm@$$domain" --phone "$$pm_phone"; \
	echo "== Site engineer"; \
	env -u ADMIN_PASSWORD npm run --silent user:create -w @pmis/api -- --company "$$CODE" --role site_engineer \
	  --name "$$CODE Site Engineer" --email "site@$$domain" --phone "$$site_phone"; \
	echo ""; \
	echo "Sign in with one of the phone numbers above and \"Send code\"."; \
	echo "Locally (npm run dev) the development SMS provider shows the code on screen."; \
	echo "The project manager and site engineer are on no project yet: the admin creates one and adds them under Company settings, Users."

# ---------- People ----------

user:
	$(call require,ROLE,$(USER_USAGE) ROLE=<role key>)
	$(create_user)

admin: override ROLE = admin
admin:
	$(create_user)

pm: override ROLE = project_manager
pm:
	$(create_user)

site-engineer: override ROLE = site_engineer
site-engineer:
	$(create_user)

supervisor: site-engineer
