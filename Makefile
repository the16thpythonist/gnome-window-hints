# SPDX-License-Identifier: GPL-2.0-or-later

UUID := $(shell sed -n 's/.*"uuid": *"\([^"]*\)".*/\1/p' metadata.json)
INSTALL_DIR := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
SOURCES := metadata.json extension.js grid.js util.js stylesheet.css LICENSE
SCHEMAS := $(wildcard schemas/*.gschema.xml)

.PHONY: all install uninstall pack test clean

all: schemas/gschemas.compiled

schemas/gschemas.compiled: $(SCHEMAS)
	glib-compile-schemas schemas

# Copies the extension into your extensions folder. GNOME Shell picks up a new
# extension at the next login; enable it with
#   gnome-extensions enable $(UUID)
install: schemas/gschemas.compiled
	rm -rf '$(INSTALL_DIR)'
	mkdir -p '$(INSTALL_DIR)/schemas'
	cp $(SOURCES) '$(INSTALL_DIR)/'
	cp $(SCHEMAS) schemas/gschemas.compiled '$(INSTALL_DIR)/schemas/'
	@echo "Installed to $(INSTALL_DIR)"

uninstall:
	rm -rf '$(INSTALL_DIR)'

# Zip for extensions.gnome.org.
pack:
	gnome-extensions pack --force --extra-source=LICENSE --extra-source=grid.js --extra-source=util.js .

# Runs the extension in a throwaway headless GNOME Shell; see tests/README.md.
test:
	tests/run-headless.sh

clean:
	rm -f schemas/gschemas.compiled *.shell-extension.zip
	rm -rf tests/out
