// Chat+ for OBS: adds a "Chat+" dock (Docks menu) showing Chat+, starts Chat+ in the background
// when OBS starts and closes it when OBS quits.
//
// Built with -DSTREAM_EDITION (make EDITION=stream) it's the Stream Manager plugin instead: it runs
// Stream Manager and adds two docks, "Chat+" and "Stream" (title, category, viewer counts).
//
// The dock shows Chat+'s own interface, served by the running Chat+ at
// http://127.0.0.1:<overlay port>/obs, in OBS's built-in browser (the same way OBS's own Twitch /
// YouTube chat docks work). OBS turns its browser panels off when it runs natively on Wayland, so
// there Qt WebEngine shows the page instead. Chat+ itself does the chat; see src-tauri/src/obs.rs.
//
// The chat dock also sizes itself like the Chat+ window does: wider for each chat opened side by
// side and for the chatter list, narrower again when they close. Chat+ says what it's showing at
// /obs-layout; the width of one chat is whatever you last dragged it to, saved in the plugin's
// config folder (OBS's own dock layout wasn't keeping it).

#include <obs-module.h>
#include <obs-frontend-api.h>
#include <util/platform.h>

#include "browser-panel.hpp"

#include <QDateTime>
#include <QDir>
#include <QDockWidget>
#include <QFile>
#include <QGuiApplication>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLabel>
#include <QMainWindow>
#include <QPointer>
#include <QProcess>
#include <QStandardPaths>
#include <QTimer>
#include <QVBoxLayout>
#include <QWebEngineView>

#include <string>
#include <vector>

#include <algorithm>
#include <cstdlib>
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#include <xcb/xcb.h>

OBS_DECLARE_MODULE()

#ifdef STREAM_EDITION
#define APP_BIN "stream-manager"
#define APP_ID "com.urmamge.streammanager"
#define APP_NAME "Stream Manager"
#define LOG_TAG "[stream-manager]"
#else
#define APP_BIN "chat-plus"
#define APP_ID "com.urmamge.chatplus"
#define APP_NAME "Chat+"
#define LOG_TAG "[chat-plus]"
#endif

MODULE_EXPORT const char *obs_module_description(void)
{
#ifdef STREAM_EDITION
	return "Stream Manager (Chat+ with stream info) as OBS docks; opens and closes with OBS.";
#else
	return "Chat+ (Twitch + YouTube chat) as an OBS dock; opens and closes with OBS.";
#endif
}

static QString chatplus_bin()
{
	QString local = QDir::homePath() + "/.local/bin/" APP_BIN;
	if (QFile::exists(local))
		return local;
	QString found = QStandardPaths::findExecutable(APP_BIN);
	return found.isEmpty() ? local : found;
}

/// Chat+'s overlay port (Settings → Overlay), default 8787.
static int chatplus_port()
{
	QFile f(QStandardPaths::writableLocation(QStandardPaths::GenericConfigLocation) +
		"/" APP_ID "/settings.json");
	if (f.open(QIODevice::ReadOnly)) {
		int p = QJsonDocument::fromJson(f.readAll()).object().value("overlayPort").toInt(0);
		if (p > 0 && p < 65536)
			return p;
	}
	return 8787;
}

static bool port_open(int port)
{
	int s = socket(AF_INET, SOCK_STREAM, 0);
	if (s < 0)
		return false;
	sockaddr_in a{};
	a.sin_family = AF_INET;
	a.sin_port = htons((uint16_t)port);
	a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
	bool ok = ::connect(s, (sockaddr *)&a, sizeof a) == 0;
	close(s);
	return ok;
}

/// A GET to Chat+'s server; the body, or "" if it didn't answer quickly.
static std::string http_get(int port, const char *path)
{
	int s = socket(AF_INET, SOCK_STREAM, 0);
	if (s < 0)
		return {};
	timeval tv{0, 300000};
	setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
	setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
	sockaddr_in a{};
	a.sin_family = AF_INET;
	a.sin_port = htons((uint16_t)port);
	a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
	std::string out;
	if (::connect(s, (sockaddr *)&a, sizeof a) == 0) {
		std::string req = std::string("GET ") + path + " HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n";
		if (send(s, req.data(), req.size(), 0) == (ssize_t)req.size()) {
			char buf[2048];
			ssize_t n;
			while ((n = recv(s, buf, sizeof buf, 0)) > 0 && out.size() < 65536)
				out.append(buf, (size_t)n);
		}
	}
	close(s);
	size_t body = out.find("\r\n\r\n");
	return body == std::string::npos ? std::string() : out.substr(body + 4);
}

static QString layout_file()
{
	char *dir = obs_module_config_path("");
	if (dir) {
		os_mkdirs(dir);
		bfree(dir);
	}
	char *p = obs_module_config_path("layout.json");
	QString f = QString::fromUtf8(p ? p : "");
	bfree(p);
	return f;
}

static void start_chatplus()
{
	// A second start hands over to a running Chat+ and does nothing with --obs, so this is safe.
	QProcess::startDetached(chatplus_bin(), {"--obs"});
}

static void stop_chatplus()
{
	QProcess::execute("pkill", {"-x", APP_BIN});
}

/// On X11 a browser dock makes OBS use about half a CPU thread the whole time it's open.
/// obs-browser keeps checking for XdndProxy on the window so it can delete it (see
/// unsetToplevelXdndProxy in its browser-panel.cpp), but CEF doesn't always set it, so the check
/// never ends. Setting it ourselves ends it, once per dock. Leaving it set breaks dragging
/// sources and scenes, so it's only there for 100 ms at a time, and we delete any CEF adds later.
class XdndProxyFix : public QObject {
public:
	XdndProxyFix()
	{
		timer.setInterval(1000);
		connect(&timer, &QTimer::timeout, this, [this] { tick(); });
	}

	~XdndProxyFix() { clear(); }

	/// Call when a panel is first shown, that's when obs-browser starts checking.
	void panelShown(QWidget *panel)
	{
		auto *x11 = qGuiApp->nativeInterface<QNativeInterface::QX11Application>();
		if (!x11)
			return;
		conn = x11->connection();
		if (!atom) {
			auto *reply = xcb_intern_atom_reply(conn, xcb_intern_atom(conn, 0, 9, "XdndProxy"), nullptr);
			if (!reply)
				return;
			atom = reply->atom;
			free(reply);
		}
		panels.push_back(panel);
		triesLeft = 30;
		timer.start();
	}

private:
	void tick()
	{
		clear();
		if (triesLeft <= 0)
			return;
		triesLeft--;
		xcb_window_t none = XCB_WINDOW_NONE;
		for (auto &p : panels)
			if (p)
				xcb_change_property(conn, XCB_PROP_MODE_REPLACE, (xcb_window_t)p->window()->winId(),
						    atom, XCB_ATOM_WINDOW, 32, 1, &none);
		xcb_flush(conn);
		QTimer::singleShot(100, this, [this] { clear(); });
	}

	void clear()
	{
		for (auto &p : panels)
			if (p)
				xcb_delete_property(conn, (xcb_window_t)p->window()->winId(), atom);
		if (conn)
			xcb_flush(conn);
	}

	QTimer timer;
	xcb_connection_t *conn = nullptr;
	xcb_atom_t atom = XCB_ATOM_NONE;
	std::vector<QPointer<QWidget>> panels;
	int triesLeft = 0;
};

static XdndProxyFix *xdndFix;

/// A dock: "Starting Chat+…" until Chat+'s server answers, then the browser panel showing
/// `page` (a path on that server, e.g. "/obs" or "/obs#stream").
class ChatPlusDock : public QWidget {
public:
	explicit ChatPlusDock(QWidget *parent, const char *page) : QWidget(parent), page(page)
	{
		setMinimumSize(200, 200);
		layout = new QVBoxLayout(this);
		layout->setContentsMargins(0, 0, 0, 0);
		status = new QLabel("Starting " APP_NAME "…", this);
		status->setAlignment(Qt::AlignCenter);
		layout->addWidget(status);
		timer.setInterval(500);
		connect(&timer, &QTimer::timeout, this, [this] { tryLoad(); });
		timer.start();
	}

	void shutdown()
	{
		timer.stop();
		layoutTimer.stop();
		shownTimer.stop();
		if (browser)
			browser->closeBrowser();
		if (web)
			web->setUrl(QUrl("about:blank"));
	}

private:
	void tryLoad()
	{
		if (browser || web)
			return timer.stop();
		int port = chatplus_port();
		if (!port_open(port)) {
			if (++tries == 20)
				status->setText("Waiting for " APP_NAME "…\n(is it installed in ~/.local/bin?)");
			if (tries % 20 == 0)
				start_chatplus();
			return;
		}
		std::string url = "http://127.0.0.1:" + std::to_string(port) + page;
		timer.stop();
		if (page == "/obs") {
			loadPerChat();
			layoutTimer.setInterval(400);
			connect(&layoutTimer, &QTimer::timeout, this, [this] { pollLayout(); });
			layoutTimer.start();
		}
		layout->removeWidget(status);
		status->hide();
		if (QCef *cef = obs_browser_init_panel()) {
			cef->init_browser();
			cef->wait_for_browser_init();
			browser = cef->create_widget(this, url);
			browser->allowAllPopups(false);
			layout->addWidget(browser);
			shownTimer.setInterval(500);
			connect(&shownTimer, &QTimer::timeout, this, [this] {
				if (!browser->isVisible())
					return;
				shownTimer.stop();
				xdndFix->panelShown(browser);
			});
			shownTimer.start();
			return;
		}
		// Wayland: OBS's browser panels are off, use Qt WebEngine.
		web = new QWebEngineView(this);
		web->page()->setBackgroundColor(QColor(14, 14, 16));
		web->setUrl(QUrl(QString::fromStdString(url)));
		layout->addWidget(web);
	}

	// ---- sizing the dock to what Chat+ shows

	QDockWidget *dockWidget()
	{
		for (QWidget *w = parentWidget(); w; w = w->parentWidget())
			if (auto *d = qobject_cast<QDockWidget *>(w))
				return d;
		return nullptr;
	}

	void loadPerChat()
	{
		QFile f(layout_file());
		if (f.open(QIODevice::ReadOnly)) {
			int w = QJsonDocument::fromJson(f.readAll()).object().value("chatWidth").toInt(0);
			if (w >= 150)
				perChat = w;
		}
	}

	void savePerChat()
	{
		QFile f(layout_file());
		if (f.open(QIODevice::WriteOnly | QIODevice::Truncate))
			f.write(QJsonDocument(QJsonObject{{"chatWidth", perChat}}).toJson(QJsonDocument::Compact));
	}

	int wanted() const { return perChat * splits + (splits - 1) + extra; }

	void applyWidth(QDockWidget *d)
	{
		int delta = wanted() - width();
		if (std::abs(delta) < 2)
			return;
		if (d->isFloating())
			d->resize(d->width() + delta, d->height());
		else if (auto *main = static_cast<QMainWindow *>(obs_frontend_get_main_window()))
			main->resizeDocks({d}, {d->width() + delta}, Qt::Horizontal);
	}

	void pollLayout()
	{
		QDockWidget *d = dockWidget();
		if (!d || !d->isVisible())
			return;
		QJsonObject l = QJsonDocument::fromJson(QByteArray::fromStdString(http_get(chatplus_port(), "/obs-layout"))).object();
		qint64 seq = (qint64)l.value("seq").toDouble(0);
		if (seq <= 0)
			return;
		qint64 now = QDateTime::currentMSecsSinceEpoch();
		if (seq != lastSeq) {
			// Chat+ opened or closed a chat or the chatter list (or just started).
			bool first = lastSeq == 0;
			lastSeq = seq;
			splits = std::max(1, l.value("splits").toInt(1));
			extra = std::max(0, l.value("extra").toInt(0));
			applyWidth(d);
			settleAt = now + 1200;
			settled = -1;
			// OBS may still be laying out its window when Chat+ first answers: do it again shortly.
			reapplyAt = first ? now + 2500 : 0;
			return;
		}
		if (reapplyAt && now >= reapplyAt) {
			reapplyAt = 0;
			applyWidth(d);
			settleAt = now + 1200;
			settled = -1;
			return;
		}
		if (now < settleAt)
			return;
		// Remember the width we ended up at; if it changes after that, you dragged it, and the
		// new width (less any chatter list) becomes the width of one chat. Not taking the width
		// we were given straight away means a squeezed dock (no room in OBS) isn't saved.
		if (settled < 0) {
			settled = width();
			return;
		}
		if (std::abs(width() - settled) > 2) {
			settled = width();
			int per = (settled - extra - (splits - 1)) / splits;
			if (per >= 150 && per != perChat) {
				perChat = per;
				savePerChat();
			}
		}
	}

	QTimer layoutTimer, shownTimer;
	qint64 lastSeq = 0, settleAt = 0, reapplyAt = 0;
	int settled = -1, splits = 1, extra = 0, perChat = 340;

	std::string page;
	QVBoxLayout *layout;
	QLabel *status;
	QTimer timer;
	QCefWidget *browser = nullptr;
	QWebEngineView *web = nullptr;
	int tries = 0;
};

static std::vector<ChatPlusDock *> docks;

static void on_event(enum obs_frontend_event ev, void *)
{
	if (ev == OBS_FRONTEND_EVENT_EXIT) {
		for (auto *d : docks)
			d->shutdown();
		delete xdndFix;
		xdndFix = nullptr;
		stop_chatplus();
	}
}

static void add_dock(QMainWindow *main, const char *id, const char *title, const char *page)
{
	auto *d = new ChatPlusDock(main, page);
	if (!obs_frontend_add_dock_by_id(id, title, d)) {
		blog(LOG_WARNING, LOG_TAG " couldn't add the %s dock", title);
		delete d;
		return;
	}
	docks.push_back(d);
}

bool obs_module_load(void)
{
	// Qt WebEngine (the Wayland fallback dock) is a second Chromium in OBS's process. On NVIDIA it
	// can't use GBM and falls back to Vulkan, and once obs-browser (CEF) starts, e.g. when adding a
	// browser source, its Vulkan memory import fails and qFatal() takes all of OBS down. A chat dock
	// doesn't need the GPU, so render it in software. Must be set before WebEngine initialises.
	QByteArray flags = qgetenv("QTWEBENGINE_CHROMIUM_FLAGS");
	if (!flags.contains("--disable-gpu"))
		qputenv("QTWEBENGINE_CHROMIUM_FLAGS", (flags + " --disable-gpu").trimmed());

	start_chatplus();
	obs_frontend_add_event_callback(on_event, nullptr);
	return true;
}

void obs_module_post_load(void)
{
	// After obs-browser has loaded. OBS owns the widget once it's a dock.
	auto *main = static_cast<QMainWindow *>(obs_frontend_get_main_window());
	xdndFix = new XdndProxyFix;
#ifdef STREAM_EDITION
	// Own dock ids, so they don't collide with the Chat+ plugin's if both are installed.
	add_dock(main, "stream-manager-chat", "Chat+", "/obs");
	add_dock(main, "stream-manager-stream", "Stream", "/obs#stream");
#else
	add_dock(main, "chat-plus", "Chat+", "/obs");
#endif
}

void obs_module_unload(void)
{
	obs_frontend_remove_event_callback(on_event, nullptr);
}
