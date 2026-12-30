# Tool versions live in package.json.
BIOME := pnpm exec biome
TSC := pnpm exec tsc
HS2_APP := /Applications/Hammerspoon 2.app
FORCE_FLAG := $(if $(FORCE),--force)
PHOTOS_FLAG := $(if $(PHOTOS),--photos)

.PHONY: ci lint fix test build-skills install-skills install verify-herdr install-apps backup-brewfile install-brew

node_modules: pnpm-lock.yaml
	pnpm install --frozen-lockfile
	@touch node_modules

ci: lint test

lint: node_modules
	$(BIOME) check .
	$(TSC) -p .
	@for config in extensions/*/tsconfig.json; do $(TSC) -p $$config || exit 1; done
	@if [ -d "$(HS2_APP)" ]; then $(TSC) -p generators/hammerspoon --noEmit; \
	else echo "Hammerspoon 2 isn't installed: skipping its type check"; fi

# Globs skip dot folders, so home/.* is named. Building the skills
# checks their includes and links.
test: node_modules build-skills
	node --experimental-vm-modules --no-warnings=ExperimentalWarning --test \
		'generators/**/tests/*.test.ts' 'bin/tests/*.test.ts' 'bin/lib/tests/*.test.ts' 'lib/tests/*.test.ts' 'extensions/*/tests/*.test.ts' 'home/.*/**/tests/*.test.ts' \
		'agents/skills/*/tests/*.test.ts'

build-skills:
	node bin/lib/build-skills.ts

fix: node_modules
	$(BIOME) check --write .

install:
	@zsh bin/install.zsh

# Not in make test: it needs Herdr App, which CI doesn't have.
verify-herdr:
	@./bin/verify-herdr.zsh

install-apps:
	@node bin/install-apps.ts $(FORCE_FLAG) $(PHOTOS_FLAG) "$(APP)" "$(PLATFORM)"

backup-brewfile:
	@./bin/backup-brewfile.zsh

install-brew:
	@./bin/install-brew.zsh

install-skills:
	@git pull --ff-only
	@zsh bin/lib/install-skills.zsh
