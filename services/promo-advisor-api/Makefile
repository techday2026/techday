.PHONY: ci ci-postgres install run test lint format docker

# Run by .github/workflows/_ci.yml. Tests need Postgres: GitHub's ubuntu runner ships one, stopped;
# start it and give the tests their own database. Locally: `make test` with TEST_DATABASE_URL set.
CI_TEST_DATABASE_URL = postgresql://postgres:postgres@localhost:5432/promo_advisor_test

ci: install lint ci-postgres
	TEST_DATABASE_URL=$(CI_TEST_DATABASE_URL) .venv/bin/pytest

ci-postgres:
	sudo systemctl start postgresql.service
	sudo -u postgres psql -qc "ALTER USER postgres PASSWORD 'postgres'"
	sudo -u postgres createdb promo_advisor_test

install:
	python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt

run:
	.venv/bin/uvicorn app.main:app --reload --port 8000 $(if $(wildcard .env),--env-file .env)

test:
	.venv/bin/pytest

lint:
	.venv/bin/ruff check . && .venv/bin/ruff format --check .

format:
	.venv/bin/ruff check --fix . && .venv/bin/ruff format .

docker:
	docker build -t promo-advisor-api .
