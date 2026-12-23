# Tool versions live in package.json.
BIOME := pnpm exec biome
TSC := pnpm exec tsc
HS2_APP := /Applications/Hammerspoon 2.app
UPDATE_FLAG := $(if $(NO_UPDATE),--no-update)
FORCE_FLAG := $(if $(FORCE),--force)

.PHONY: ci lint fix test test-skills-unit test-skills test-skills-codex build-skills install-skills install check-herdr install-apps save-brew install-brew install-brew-force

node_modules: pnpm-lock.yaml
	pnpm install --frozen-lockfile
	@touch node_modules

# What CI runs.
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
		'generators/**/tests/*.test.ts' 'bin/tests/*.test.ts' 'lib/tests/*.test.ts' 'extensions/*/tests/*.test.ts' 'home/.*/**/tests/*.test.ts' \
		'agents/skills/*/tests/*.test.ts'

# The skills e2e harness's own tests: no agents or tokens, but they need the
# macOS sandbox and wt, so CI doesn't run them.
test-skills-unit:
	node --test tests/skills-e2e/fake-gh/gh.test.ts tests/skills-e2e/lib/sandbox.test.ts

# Runs the goerwin-* skills end to end with headless agents (costs tokens):
# make test-skills SCENARIOS="own-branch" AGENT=claude MODEL=sonnet RUNS=1
test-skills: test-skills-unit
	caffeinate -i node tests/skills-e2e/run.ts $(SCENARIOS) --agent $(or $(AGENT),claude) \
		$(if $(MODEL),--model $(MODEL)) $(if $(EFFORT),--effort $(EFFORT)) \
		--runs $(or $(RUNS),1) --parallel

# Optional second opinion: the same scenarios with Codex (gpt-5.6-terra, high).
test-skills-codex:
	$(MAKE) test-skills AGENT=codex

build-skills:
	node lib/build-skills.ts

fix: node_modules
	$(BIOME) check --write .

install:
	zsh bin/install.zsh $(UPDATE_FLAG)

# Not in make test: it needs Herdr App, which CI doesn't have.
check-herdr:
	@./bin/check-herdr.zsh

install-apps:
	@node bin/install-apps.ts $(UPDATE_FLAG) $(FORCE_FLAG) "$(APP)" "$(PLATFORM)"

save-brew:
	@./bin/save-brew.zsh

install-brew:
	@./bin/install-brew.zsh

install-brew-force:
	@./bin/install-brew-force.zsh

install-skills:
	zsh bin/install-skills.zsh $(UPDATE_FLAG)
