# Builds the OBS plugin (no CMake needed): make && make install   (then restart OBS)
# Stream Manager's plugin: make EDITION=stream && make EDITION=stream install
EDITION ?= chat
ifeq ($(EDITION),stream)
NAME = stream-manager-obs
EXTRA = -DSTREAM_EDITION
else
NAME = chat-plus-obs
EXTRA =
endif
CXXFLAGS ?= -O2
CXXFLAGS += -std=c++17 -fPIC -Wall -Ivendor $(EXTRA) $(filter-out -std=% -Werror%,$(shell pkg-config --cflags libobs Qt6Widgets Qt6WebEngineWidgets xcb)) -I/usr/include/obs
LIBS = $(shell pkg-config --libs libobs Qt6Widgets Qt6WebEngineWidgets xcb) -lobs-frontend-api
DEST = $(HOME)/.config/obs-studio/plugins/$(NAME)

build/$(NAME).so: src/plugin.cpp vendor/browser-panel.hpp
	mkdir -p build
	$(CXX) $(CXXFLAGS) -shared -o $@ src/plugin.cpp $(LIBS)

install: build/$(NAME).so
	install -Dm755 $< $(DEST)/bin/64bit/$(NAME).so
	mkdir -p $(DEST)/data

clean:
	rm -rf build
.PHONY: install clean
