BIOME := npm_config_registry=https://registry.npmjs.org npx @biomejs/biome@2.5.3
TSC := npm_config_registry=https://registry.npmjs.org npx -y -p typescript@7.0.2 tsc
HS2_TYPES := /Applications/Hammerspoon 2.app/Contents/Resources/hammerspoon.d.ts
UPDATE_FLAG := $(if $(NO_UPDATE),--no-update)

.PHONY: lint fix test test-skills test-skills-codex build-skills install-skills install install-apps save-brew install-brew install-brew-force

lint:
	$(BIOME) check .
	@if [ -f "$(HS2_TYPES)" ]; then $(TSC) -p generators/hammerspoon; \
	else echo "Hammerspoon 2 isn't installed: skipping its type check"; fi

test:
	node --experimental-vm-modules --no-warnings=ExperimentalWarning --test 'generators/**/tests/*.test.mjs'
	uv run --quiet --no-project --with tomlkit python3 -m unittest discover -s bin/tests

# Runs the goerwin-* skills end to end with headless agents (costs tokens):
# make test-skills SCENARIOS="own-branch" AGENT=claude MODEL=sonnet RUNS=1
test-skills:
	node --test tests/skills-e2e/fake-gh/gh.test.mjs tests/skills-e2e/lib/sandbox.test.mjs
	caffeinate -i node tests/skills-e2e/run.mjs $(SCENARIOS) --agent $(or $(AGENT),claude) \
		$(if $(MODEL),--model $(MODEL)) $(if $(EFFORT),--effort $(EFFORT)) \
		--runs $(or $(RUNS),1) --parallel

# Optional second opinion: the same scenarios with Codex (gpt-5.6-terra, high).
test-skills-codex:
	$(MAKE) test-skills AGENT=codex

build-skills:
	node lib/build-skills.mjs

fix:
	$(BIOME) check --write .

install:
	zsh bin/install.zsh $(UPDATE_FLAG)

install-apps:
	@zsh bin/install-apps.zsh $(UPDATE_FLAG) "$(APP)" "$(PLATFORM)"

save-brew:
	@./bin/save-brew.zsh

install-brew:
	@./bin/install-brew.zsh

install-brew-force:
	@./bin/install-brew-force.zsh

install-skills:
	zsh bin/install-skills.zsh $(UPDATE_FLAG)
