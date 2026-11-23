# Builds the Chat+ OBS plugin (no CMake needed): make && make install   (then restart OBS)
CXXFLAGS ?= -O2
CXXFLAGS += -std=c++17 -fPIC -Wall -Ivendor $(filter-out -std=% -Werror%,$(shell pkg-config --cflags libobs Qt6Widgets Qt6WebEngineWidgets)) -I/usr/include/obs
LIBS = $(shell pkg-config --libs libobs Qt6Widgets Qt6WebEngineWidgets) -lobs-frontend-api
DEST = $(HOME)/.config/obs-studio/plugins/chat-plus-obs

build/chat-plus-obs.so: src/plugin.cpp vendor/browser-panel.hpp
	mkdir -p build
	$(CXX) $(CXXFLAGS) -shared -o $@ src/plugin.cpp $(LIBS)

install: build/chat-plus-obs.so
	install -Dm755 $< $(DEST)/bin/64bit/chat-plus-obs.so
	mkdir -p $(DEST)/data

clean:
	rm -rf build
.PHONY: install clean
