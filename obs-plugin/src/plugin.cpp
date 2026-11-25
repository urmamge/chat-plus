// Chat+ for OBS: adds a "Chat+" dock (Docks menu) showing Chat+, starts Chat+ in the background
// when OBS starts and closes it when OBS quits.
//
// The dock shows Chat+'s own interface, served by the running Chat+ at
// http://127.0.0.1:<overlay port>/obs, in OBS's built-in browser (the same way OBS's own Twitch /
// YouTube chat docks work). OBS turns its browser panels off when it runs natively on Wayland, so
// there Qt WebEngine shows the page instead. Chat+ itself does the chat; see src-tauri/src/obs.rs.

#include <obs-module.h>
#include <obs-frontend-api.h>
#include <util/platform.h>

#include "browser-panel.hpp"

#include <QDir>
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLabel>
#include <QMainWindow>
#include <QProcess>
#include <QStandardPaths>
#include <QTimer>
#include <QVBoxLayout>
#include <QWebEngineView>

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

OBS_DECLARE_MODULE()

MODULE_EXPORT const char *obs_module_description(void)
{
	return "Chat+ (Twitch + YouTube chat) as an OBS dock; opens and closes with OBS.";
}

static QString chatplus_bin()
{
	QString local = QDir::homePath() + "/.local/bin/chat-plus";
	if (QFile::exists(local))
		return local;
	QString found = QStandardPaths::findExecutable("chat-plus");
	return found.isEmpty() ? local : found;
}

/// Chat+'s overlay port (Settings → Overlay), default 8787.
static int chatplus_port()
{
	QFile f(QStandardPaths::writableLocation(QStandardPaths::GenericConfigLocation) +
		"/com.urmamge.chatplus/settings.json");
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

static void start_chatplus()
{
	// A second start hands over to a running Chat+ and does nothing with --obs, so this is safe.
	QProcess::startDetached(chatplus_bin(), {"--obs"});
}

static void stop_chatplus()
{
	QProcess::execute("pkill", {"-x", "chat-plus"});
}

/// The dock: "Starting Chat+…" until Chat+'s server answers, then the browser panel.
class ChatPlusDock : public QWidget {
public:
	explicit ChatPlusDock(QWidget *parent = nullptr) : QWidget(parent)
	{
		setMinimumSize(200, 200);
		layout = new QVBoxLayout(this);
		layout->setContentsMargins(0, 0, 0, 0);
		status = new QLabel("Starting Chat+…", this);
		status->setAlignment(Qt::AlignCenter);
		layout->addWidget(status);
		timer.setInterval(500);
		connect(&timer, &QTimer::timeout, this, [this] { tryLoad(); });
		timer.start();
	}

	void shutdown()
	{
		timer.stop();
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
				status->setText("Waiting for Chat+…\n(is it installed in ~/.local/bin?)");
			if (tries % 20 == 0)
				start_chatplus();
			return;
		}
		std::string url = "http://127.0.0.1:" + std::to_string(port) + "/obs";
		timer.stop();
		layout->removeWidget(status);
		status->hide();
		if (QCef *cef = obs_browser_init_panel()) {
			cef->init_browser();
			cef->wait_for_browser_init();
			browser = cef->create_widget(this, url);
			browser->allowAllPopups(false);
			layout->addWidget(browser);
			return;
		}
		// Wayland: OBS's browser panels are off, use Qt WebEngine.
		web = new QWebEngineView(this);
		web->page()->setBackgroundColor(QColor(14, 14, 16));
		web->setUrl(QUrl(QString::fromStdString(url)));
		layout->addWidget(web);
	}

	QVBoxLayout *layout;
	QLabel *status;
	QTimer timer;
	QCefWidget *browser = nullptr;
	QWebEngineView *web = nullptr;
	int tries = 0;
};

static ChatPlusDock *dock = nullptr;

static void on_event(enum obs_frontend_event ev, void *)
{
	if (ev == OBS_FRONTEND_EVENT_EXIT) {
		if (dock)
			dock->shutdown();
		stop_chatplus();
	}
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
	dock = new ChatPlusDock(main);
	if (!obs_frontend_add_dock_by_id("chat-plus", "Chat+", dock)) {
		blog(LOG_WARNING, "[chat-plus] couldn't add the Chat+ dock");
		delete dock;
		dock = nullptr;
	}
}

void obs_module_unload(void)
{
	obs_frontend_remove_event_callback(on_event, nullptr);
}
