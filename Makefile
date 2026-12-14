.DEFAULT_GOAL := help
SHELL := /bin/bash

WEB_PORT ?= 8080
WEB_VENV ?= .venv-health-ui
WEB_PYTHON ?= $(WEB_VENV)/bin/python
# Must match the base image in src/web/Dockerfile so local runs use the same interpreter as the container.
PYTHON_VERSION ?= 3.14

.PHONY: help env deps ui dev dev-local gate capture-deps onboarding-tour core-walkthrough playground-up build-local-mcp

gate:
	@scripts/local-env.sh > /dev/null

help:
	@echo "make dev       start the web app locally against the selected azd environment"
	@echo "make dev-local start the web app offline without Azure sign-in"
	@echo "make ui        build the SPA that web serves from src/web/ui/dist"
	@echo "make env       print the azd environment mapping without starting anything"
	@echo "make onboarding-tour   record the offline builder and regenerate the illustrated guide"
	@echo "make core-walkthrough  record the main website with the saved CORE model and health history"
	@echo "make playground-up   run the MCP App Playground in containers with the Cosmos DB emulator"
	@echo
	@echo "make dev and make env require a provisioned azd environment. make dev-local needs no Azure login."
	@echo "web http://127.0.0.1:$(WEB_PORT)"

env:
	@scripts/local-env.sh

deps:
	@set -e; \
	have="$$($(WEB_PYTHON) -c 'import sys;print("%d.%d"%sys.version_info[:2])' 2>/dev/null || true)"; \
	want="$$(printf '%s' '$(PYTHON_VERSION)' | cut -d. -f1,2)"; \
	if [ -z "$$have" ]; then \
	  uv venv --python $(PYTHON_VERSION) $(WEB_VENV); \
	elif [ "$$have" != "$$want" ]; then \
	  printf 'VENV_MISMATCH %s is Python %s but PYTHON_VERSION=%s expects %s\n' \
	    '$(WEB_VENV)' "$$have" '$(PYTHON_VERSION)' "$$want" >&2; \
	  printf 'VENV_MISMATCH remove it and re-run: rm -rf %s && make deps\n' '$(WEB_VENV)' >&2; \
	  exit 1; \
	fi; \
	uv pip install --python $(WEB_PYTHON) --quiet --requirement src/web/requirements.txt; \
	[ -d src/web/ui/node_modules ] || npm --prefix src/web/ui ci --no-audit --no-fund

ui: deps
	@npm --prefix src/web/ui run build

capture-deps: deps
	@command -v ffmpeg >/dev/null || { echo "Install FFmpeg to encode the walkthrough animations."; exit 1; }
	@cd src/web/ui && npx --no-install playwright install chromium

onboarding-tour: capture-deps
	@npm --prefix src/web/ui run e2e -- --config playwright.onboarding.config.ts

core-walkthrough: capture-deps
	@npm --prefix src/web/ui run e2e -- --config playwright.core.config.ts

dev: gate ui
	@set -e; \
	vars="$$(scripts/local-env.sh)"; \
	eval "$$vars"; \
	exec $(WEB_PYTHON) -m uvicorn --app-dir src/web/app \
	  --host 127.0.0.1 --port $(WEB_PORT) main:app

dev-local: ui
	@set -e; \
	vars="$$(scripts/local-env.sh --offline)"; \
	eval "$$vars"; \
	exec $(WEB_PYTHON) -m uvicorn --app-dir src/web/app \
	  --host 127.0.0.1 --port $(WEB_PORT) main:app

playground-up:
	@docker compose -f src/playground/compose.yaml up --build

build-local-mcp:
	@scripts/build-local-mcp.sh

