# hermes-claude-ui

Giao diện kiểu Claude cho [Hermes Agent](https://github.com/NousResearch/hermes-agent): skin, theme desktop và các plugin sửa UI của Hermes Desktop.

Mọi plugin là file JavaScript chạy trong app desktop. Plugin không cần API key và không có bước build. Chỉ `excalidraw` gọi mạng: plugin này tải editor Excalidraw và React từ `esm.sh`.

## Cài nhanh: nhờ agent

Gửi câu này cho Hermes (hoặc agent bất kỳ có terminal):

> Cài theme và plugin UI từ https://github.com/RectorPh/hermes-claude-ui theo mục "Cho agent" trong README.

Câu này dùng được cho cả macOS và Windows.

### Windows: cài trọn bộ

Muốn có đủ giao diện, Claude chạy trong Hermes bằng gói Claude Pro/Max/Team, Claude Switcher để đổi tài khoản, và [Icon Switcher](https://github.com/RectorPh/hermes-icon-switcher) để đổi icon Hermes, gửi câu này:

> Đọc https://github.com/RectorPh/hermes-claude-ui/blob/main/SETUP-WINDOWS.md rồi làm theo từng bước. Trả lời mình bằng tiếng Việt.

## Cài tay trên Windows

Không cần git. Mở **PowerShell** (không cần quyền Admin) và dán một dòng:

```powershell
irm https://raw.githubusercontent.com/RectorPh/hermes-claude-ui/main/install.ps1 | iex
```

Lệnh này tải repo về thư mục tạm và cài vào `%LOCALAPPDATA%\hermes` (thư mục Hermes trên Windows). Muốn truyền tùy chọn, ví dụ skin sáng:

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/RectorPh/hermes-claude-ui/main/install.ps1))) -Skin claude-light
```

Nếu đã clone repo: `powershell -ExecutionPolicy Bypass -File install.ps1`. Các tùy chọn giống `install.sh`: `-Skin claude-dark|claude-light|none`, `-Skip excalidraw,btw-sidebar`, `-List`, `-DryRun`, `-Uninstall`. Bản Windows không có `titlebar-drag-gaps` (lỗi đó chỉ có trên macOS).

Sau khi cài, làm ba bước ở mục dưới, chỉ thay ⌘K bằng **Ctrl+K**.

## Cài tay trên macOS / Linux

```bash
git clone https://github.com/RectorPh/hermes-claude-ui ~/hermes-claude-ui
cd ~/hermes-claude-ui
./install.sh
```

Sau khi cài:

1. Chờ vài giây. App desktop tự load plugin. Nếu plugin không hiện, bấm ⌘K → **Reload desktop plugins**.
2. Vào Settings → Appearance và chọn theme **Claude**. Nút Light/Dark dùng được với theme này.
3. Vào Settings → Plugins để tắt plugin bạn không muốn dùng.

## Có gì trong repo

| Thành phần | Loại | Tác dụng |
|---|---|---|
| `claude-dark`, `claude-light` | Skin | Màu Claude cho CLI, TUI và desktop. Script đặt `claude-dark` làm mặc định. |
| `claude-theme` | Plugin | Thêm theme desktop **Claude** có cặp Light (nền giấy ấm) và Dark (xám Claude Code), accent màu clay. |
| `btw-sidebar` | Plugin | Hiện câu hỏi `/btw` trong sidebar ẩn/hiện được. Lưu lịch sử theo từng chat và ra file Markdown. |
| `scroll-hold` | Plugin | Ngăn chat tự cuộn xuống cuối khi bạn đọc tin cũ lúc agent đang trả lời. |
| `composer-click-focus` | Plugin | Ô nhập chỉ nhận focus khi bạn click hoặc gõ phím, không nhận focus khi chuột chỉ lướt qua chat. |
| `resume-shortcut` | Plugin | ⌘E (Windows: Ctrl+E) mở bộ chuyển session. Enter mở session trong tab mới. |
| `hide-composer-placeholder` | Plugin | Ẩn các dòng gợi ý ngẫu nhiên trong ô nhập trống. |
| `excalidraw` + skill `excalidraw-canvas` | Plugin + skill | Vẽ sơ đồ Excalidraw sửa được ngay trong chat qua `::excalidraw{file="x.excalidraw"}`, và có trang **Excalidraw** ở sidebar. |
| `titlebar-drag-gaps` | Plugin (tùy chọn) | Sửa lỗi không kéo được cửa sổ từ thanh tiêu đề trên macOS 27.2.x. Chỉ cài khi máy có lỗi này. |
| `claude-switcher-windows` | App Windows | Icon ở khay hệ thống: xem hạn mức và đổi giữa nhiều tài khoản Claude. Đổi luôn tài khoản Hermes đang dùng. Cài theo `SETUP-WINDOWS.md`, hoặc double-click `ClaudeSwitcher-Setup.cmd`. `install.ps1` không cài app này. |

## Tùy chọn của `install.sh`

| Lệnh | Tác dụng |
|---|---|
| `./install.sh` | Cài bộ mặc định và đặt skin `claude-dark`. |
| `./install.sh --skin claude-light` | Đặt skin sáng. |
| `./install.sh --skin none` | Giữ nguyên skin đang dùng. |
| `./install.sh --skip excalidraw` | Bỏ một plugin. Lặp lại cờ này để bỏ nhiều plugin. |
| `./install.sh --with-dragfix` | Cài thêm `titlebar-drag-gaps`. |
| `./install.sh --list` | In danh sách thành phần. |
| `./install.sh --dry-run` | Chỉ in các lệnh, không ghi file. |
| `./install.sh --uninstall` | Gỡ mọi thứ repo này cài. Nếu skin đang là `claude-*`, script trả skin về `default`. |

Script ghi vào `$HERMES_HOME` (mặc định `~/.hermes`). Nếu một file cùng tên đã tồn tại, script chép bản cũ vào `~/.hermes/backups/hermes-claude-ui-<thời gian>/` trước khi ghi đè.

## Cập nhật

```bash
cd ~/hermes-claude-ui && git pull && ./install.sh --skin none
```

Windows: chạy lại dòng `irm ... | iex` ở trên với `-Skin none`, hoặc `git pull` rồi `powershell -ExecutionPolicy Bypass -File install.ps1 -Skin none`.

App desktop tự nạp lại plugin khi file thay đổi.

## Cho agent

Làm đúng các bước sau. Không sửa `config.yaml` bằng tay.

**Nếu máy là Windows** (PowerShell, không có bash): bỏ qua các bước macOS bên dưới và làm như sau.

1. Kiểm tra Hermes đã cài: `Test-Path "$env:LOCALAPPDATA\hermes"` (hoặc `$env:HERMES_HOME` nếu biến này có giá trị). Nếu kết quả là `False`, dừng lại và báo cho người dùng.
2. Hỏi người dùng skin sáng hay tối (`claude-dark` mặc định, `claude-light`, hoặc `none`). Nếu không hỏi được, dùng `claude-dark`.
3. Chạy: `& ([scriptblock]::Create((irm https://raw.githubusercontent.com/RectorPh/hermes-claude-ui/main/install.ps1))) -Skin <lựa chọn>`
4. Kiểm tra: `Get-ChildItem "$env:LOCALAPPDATA\hermes\desktop-plugins"` phải có `claude-theme`, `btw-sidebar`, `scroll-hold`, `composer-click-focus`, `resume-shortcut`, `hide-composer-placeholder`, `excalidraw`.
5. Báo cho người dùng ba bước "Sau khi cài" (dùng Ctrl+K thay ⌘K). Agent không tự chọn theme desktop được: người dùng chọn **Claude** trong Settings → Appearance.

**macOS / Linux:**

1. Kiểm tra Hermes đã cài: `ls "${HERMES_HOME:-$HOME/.hermes}"`. Nếu thư mục không tồn tại, dừng lại và báo cho người dùng.
2. Clone repo. Nếu repo đã có, pull bản mới:
   ```bash
   if [ -d ~/hermes-claude-ui/.git ]; then git -C ~/hermes-claude-ui pull --ff-only; else git clone https://github.com/RectorPh/hermes-claude-ui ~/hermes-claude-ui; fi
   ```
3. Hỏi người dùng hai câu trong một lần hỏi:
   - Skin sáng hay tối? (`claude-dark` là mặc định, `claude-light`, hoặc `none` để giữ skin hiện tại)
   - Có bị lỗi không kéo được cửa sổ Hermes từ thanh tiêu đề không? Nếu có, thêm `--with-dragfix`.
   Nếu không hỏi được người dùng, dùng `claude-dark` và không thêm `--with-dragfix`.
4. Chạy script: `cd ~/hermes-claude-ui && ./install.sh --skin <lựa chọn> [--with-dragfix]`.
5. Kiểm tra kết quả: `ls ~/.hermes/desktop-plugins` phải có `claude-theme`, `btw-sidebar`, `scroll-hold`, `composer-click-focus`, `resume-shortcut`, `hide-composer-placeholder`, `excalidraw`.
6. Báo cho người dùng ba bước "Sau khi cài" ở mục **Cài tay**. Agent không tự chọn theme desktop được: người dùng chọn **Claude** trong Settings → Appearance.

## Gỡ cài đặt

```bash
cd ~/hermes-claude-ui && ./install.sh --uninstall
```

Windows: `powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall` (trong thư mục repo), hoặc dòng `irm` ở trên với `-Uninstall`.

## Ghi chú

- Plugin dùng SDK `@hermes/plugin-sdk` của Hermes Desktop. Nếu một bản Hermes mới đổi SDK và plugin lỗi, app hiện toast tên plugin. Tắt plugin đó trong Settings → Plugins.
- `excalidraw/plugin.js` là file build từ `excalidraw/src/`. Sửa trong `src/`, rồi chạy `python3 src/build.py` trong thư mục `excalidraw`.
- Nếu máy không vào được `esm.sh`, canvas Excalidraw không mở. Các plugin khác vẫn chạy.
- Lần đầu mở trang Excalidraw, app hỏi quyền vào một thư mục để lưu bản vẽ (gợi ý `~/Documents/Excalidraw`).

## License

MIT
