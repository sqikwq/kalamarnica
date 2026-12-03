SHELL := /bin/bash
COMPOSE := docker compose

.PHONY: install dev test build typecheck check up down logs restart ps health

install:
	npm ci

dev:
	npm run dev

test:
	npm test

build:
	npm run build

typecheck:
	npm run typecheck

check: typecheck test build

up:
	$(COMPOSE) up -d --build

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f --tail=100

restart:
	$(COMPOSE) restart bot

ps:
	$(COMPOSE) ps

health:
	curl -fsS http://127.0.0.1:$${HEALTH_PORT:-8080}/healthz && echo
