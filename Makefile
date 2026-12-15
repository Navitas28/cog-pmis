# Shortcuts for the npm scripts, and for setting up companies and their people from the command line.
# Run `make` (or `make help`) for the list. The npm scripts stay the source of truth; this file only wraps them.
#
# Variables are passed to the commands through the environment and quoted there, so names with spaces work:
#   make pm COMPANY=cognecto NAME="Priya Menon" EMAIL=priya@cognecto.in PHONE="98111 00002" PROJECTS="TOWER-A TOWER-B"
#
# Everything runs against the same database as the API: the repo-root .env (Supabase) when it exists, else local.

SHELL := /bin/sh
.DEFAULT_GOAL := help

export CODE NAME ADMIN_NAME ADMIN_EMAIL ADMIN_PHONE COMPANY ROLE EMAIL PHONE PROJECTS

COMPANY_USAGE = Usage: make $@ CODE=<code> NAME="<company>" ADMIN_NAME="<name>" ADMIN_EMAIL=<email> ADMIN_PHONE=<phone>
USER_USAGE = Usage: make $@ COMPANY=<code> NAME="<name>" EMAIL=<email> PHONE=<phone> [PROJECTS="<project code> ..."]

# $(call require,VARS,usage): stops with a clear message when one of VARS is missing or empty.
require = $(foreach v,$(1),$(if $(strip $($(v))),,$(error $(v) is missing. $(2))))

# $(call create_user,role key): adds a person with that role. Only admins get a password, so ADMIN_PASSWORD is
# dropped for every other role rather than refused.
define create_user
	$(call require,COMPANY NAME EMAIL PHONE,$(USER_USAGE))
	@set -e; set --; for p in $$PROJECTS; do set -- "$$@" --project "$$p"; done; \
	$(if $(filter admin,$(1)),,env -u ADMIN_PASSWORD) npm run --silent user:create -- --company "$$COMPANY" --role "$(1)" --name "$$NAME" --email "$$EMAIL" --phone "$$PHONE" "$$@"
endef

.PHONY: help up install migrate seed dev test e2e check company test-company user admin pm site-engineer supervisor tester-setup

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
	@echo "  make tester-setup CODE=<code> [NAME=\"<company>\"]"
	@echo "                       A test company with a dummy admin, project manager and site engineer"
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

# One test company with one person per system role. Their phones are Indian mobiles derived from CODE (9, six digits
# from a checksum of CODE, then 001, 002 and 003), so the same CODE always gives the same numbers. They are made-up
# numbers that may belong to strangers: on a database whose API sends real SMS, give testers their own phones with
# make test-company and make pm / site-engineer instead.
tester-setup:
	$(call require,CODE,Usage: make tester-setup CODE=<code> [NAME="<company>"])
	@set -e; \
	base=$$(printf '%s' "$$CODE" | cksum | awk '{ printf "+919%06d", $$1 % 1000000 }'); \
	company="$${NAME:-Test company $$CODE}"; \
	domain=$$(printf '%s' "$$CODE" | tr 'A-Z' 'a-z').test; \
	npm run --silent build -w @pmis/shared; \
	echo "== Test company and its admin"; \
	npm run --silent tenant:create -w @pmis/api -- --code "$$CODE" --name "$$company" \
	  --admin-name "$$CODE Admin" --admin-email "admin@$$domain" --admin-phone "$${base}001" --test; \
	echo "== Project manager"; \
	env -u ADMIN_PASSWORD npm run --silent user:create -w @pmis/api -- --company "$$CODE" --role project_manager \
	  --name "$$CODE Project Manager" --email "pm@$$domain" --phone "$${base}002"; \
	echo "== Site engineer"; \
	env -u ADMIN_PASSWORD npm run --silent user:create -w @pmis/api -- --company "$$CODE" --role site_engineer \
	  --name "$$CODE Site Engineer" --email "site@$$domain" --phone "$${base}003"; \
	echo ""; \
	echo "Sign in with one of the phone numbers above and \"Send code\"."; \
	echo "Locally (npm run dev) the development SMS provider shows the code on screen."; \
	echo "The project manager and site engineer are on no project yet: the admin creates one and adds them under Company settings, Users."

# ---------- People ----------

user:
	$(call require,ROLE,$(USER_USAGE) ROLE=<role key>)
	$(call create_user,$(ROLE))

admin:
	$(call create_user,admin)

pm:
	$(call create_user,project_manager)

site-engineer:
	$(call create_user,site_engineer)

supervisor: site-engineer
