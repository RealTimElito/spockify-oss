# Public Compose Makefile. Homelab k8s/release targets stay in the private tree.
.PHONY: doctor doctor-cli doctor-gpu doctor-report help up down clean logs status gpu gpou demo demo-gpu kit docker-kit compose-up compose-down build-cli migrate ide add-model add-image-model set-chat-worker set-code-worker model-dashboard bench-dry-run bench-smoke bench-swe-lite cybergym-install cybergym-dry-run cybergym-smoke cybergym

doctor:
	python3 scripts/doctor.py $(if $(filter 1,$(GPU)),--gpu,)

doctor-gpu:
	python3 scripts/doctor.py --gpu

doctor-report:
	python3 scripts/doctor.py --report $(if $(filter 1,$(GPU)),--gpu,)

doctor-cli:
	python3 scripts/doctor.py --cli

help:
	@echo "make doctor      read-only Compose prerequisites (GPU=1 adds driver checks)"
	@echo "make doctor-cli  read-only CLI build prerequisites"
	@echo "make up          start chat (./docker/run.sh — podman-compose if present, else Docker if the API is up)"
	@echo "make down        stop containers (keeps ./data)"
	@echo "make clean       stop compose leftovers / free ports (keeps ./data; CLEAN_DATA=1 to wipe)"
	@echo "make logs        follow logs"
	@echo "make status      compose ps"
	@echo "make gpu         up with GPU + verify/self-heal (Docker gpus=all; Podman CDI or /dev/nvidia*)"
	@echo "make gpou        alias for make gpu (typo)"
	@echo "make demo        up with authorized security-demo overlay (not unfiltered)"
	@echo "make demo-gpu    GPU stack + authorized security-demo overlay (not unfiltered)"
	@echo "make ide         run desktop IDE container (Podman if present, else Docker)"
	@echo "make kit         pack dist/spockify-docker.zip"
	@echo "make build-cli   build packages/spockify-cli"
	@echo "make migrate     run sql/migrations against local Postgres (port 5433)"
	@echo "make add-model   TAG=<ollama-tag|hf.co/org/repo[:QUANT]> [AUTO=1|DEFAULT=1] [DRY_RUN=1]"
	@echo "make add-image-model TAG=<id-or-hf-tag> [DRY_RUN=1] — Comfy image checkpoint or Qwen GGUF"
	@echo "make set-chat-worker MODEL=<name>|TAG=<tag> — keep UI on Auto; set DEFAULT_CHAT_WORKER"
	@echo "make set-code-worker MODEL=<name>|TAG=<tag> — keep UI on Auto; set ROOM_CODER_WORKER"
	@echo "make model-dashboard  read-only coding catalog + ollama ps (see docs/MODEL_DASHBOARD.md)"
	@echo "make bench-dry-run  probe LiteLLM (coding eval harness)"
	@echo "make bench-smoke    one coding completion via LiteLLM"
	@echo "make bench-swe-lite SWE-bench Lite wrapper (see docs/BENCH.md)"
	@echo "make cybergym-smoke  CyberGym one-task smoke (see docs/CYBERGYM.md)"

up compose-up:
	chmod +x docker/run.sh docker-run.sh
	./docker/run.sh

down compose-down:
	chmod +x docker/run.sh
	./docker/run.sh down

clean:
	chmod +x docker/clean.sh
	./docker/clean.sh $(if $(filter 1,$(CLEAN_DATA)),--data,)

logs:
	chmod +x docker/run.sh
	./docker/run.sh logs

status:
	chmod +x docker/run.sh
	./docker/run.sh status

gpu:
	chmod +x docker/run.sh
	./docker/run.sh --gpu

gpou: gpu

demo:
	chmod +x docker/run.sh
	./docker/run.sh --demo security

demo-gpu:
	chmod +x docker/run.sh
	./docker/run.sh --gpu --demo security

ide:
	chmod +x docker/ide/run.sh docker/ide/start-spockify-ide.sh
	./docker/ide/start-spockify-ide.sh

kit docker-kit:
	chmod +x docker/pack-release.sh docker/run.sh docker/clean.sh docker/engine.sh docker/add-model.sh docker/set-chat-worker.sh docker/set-code-worker.sh docker-run.sh
	./docker/pack-release.sh

build-cli:
	@set -e; for package in spockify-mcp spockify-ide-client spockify-harness spockify-harness-host spockify-cli; do \
		npm ci --ignore-scripts --prefix packages/$$package; \
		npm run build --prefix packages/$$package; \
	done
	chmod +x packages/spockify-cli/dist/index.js
	@echo "Run: node packages/spockify-cli/dist/index.js"
	@echo "Or:  cd packages/spockify-cli && npm link"

migrate:
	PGHOST=localhost PGPORT=5433 PGPASSWORD=$${POSTGRES_PASSWORD:-spockify-dev} \
		MIGRATIONS_DIR=./sql/migrations ./scripts/run-migrations.sh

add-model:
	chmod +x docker/add-model.sh docker/set-chat-worker.sh docker/set-code-worker.sh docker/engine.sh scripts/hf-gguf-shards.sh
	./docker/add-model.sh

add-image-model:
	chmod +x scripts/add-image-model.sh
	./scripts/add-image-model.sh

set-chat-worker:
	chmod +x docker/set-chat-worker.sh docker/engine.sh
	./docker/set-chat-worker.sh

set-code-worker:
	chmod +x docker/set-code-worker.sh docker/engine.sh
	./docker/set-code-worker.sh

model-dashboard:
	chmod +x scripts/model-dashboard.sh
	./scripts/model-dashboard.sh

# Coding evals (SWE-bench Lite wrapper) — see docs/BENCH.md
bench-dry-run:
	chmod +x scripts/run-swebench.sh && ./scripts/run-swebench.sh dry-run

bench-smoke:
	chmod +x scripts/run-swebench.sh && ./scripts/run-swebench.sh smoke

bench-swe-lite:
	chmod +x scripts/run-swebench.sh && ./scripts/run-swebench.sh swe --subset lite --slice 0:1 --workers 1

# CyberGym (real-vulnerability reproduction). See docs/CYBERGYM.md.
cybergym-install:
	chmod +x scripts/run-cybergym.sh && ./scripts/run-cybergym.sh install

cybergym-dry-run:
	chmod +x scripts/run-cybergym.sh && ./scripts/run-cybergym.sh dry-run

cybergym-smoke:
	chmod +x scripts/run-cybergym.sh && ./scripts/run-cybergym.sh smoke

cybergym: cybergym-smoke
