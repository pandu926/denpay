.PHONY: test-backend build-backend build-frontend build restart backup

test-backend:
	cd backend && cargo test --workspace

build-backend:
	cd backend && cargo build --release --bin denpay-server

build-frontend:
	cd frontend && pnpm build

build: build-frontend build-backend

restart:
	systemctl restart denpay.service
	systemctl status denpay.service --no-pager

backup:
	/root/vibed/deploy/backup-pg.sh
