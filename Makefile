.PHONY: up down logs test clean

up:
	docker compose up --build -d --wait

down:
	docker compose down

logs:
	docker compose logs -f

# A separate Compose project and volume prevent tests from altering demo data.
test:
	WALLET_PORT=0 docker compose -p wallet319-test up --build -d --wait db migrate app nginx
	WALLET_PORT=0 docker compose -p wallet319-test --profile test run --build --rm test

# Explicit destructive cleanup; never part of up/down.
clean:
	docker compose down --volumes
