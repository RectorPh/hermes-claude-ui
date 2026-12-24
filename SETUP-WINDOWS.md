# Cài Hermes giống máy bạn mình (Windows)

Bạn là agent đang chạy trên máy Windows của mình (Hermes hoặc Claude Code). Hãy cài 4 thứ sau. Ba thứ đầu nằm trong repo https://github.com/RectorPh/hermes-claude-ui, thứ tư có repo riêng:

1. **Claude trong Hermes**: Hermes chạy model Claude bằng gói Claude Pro/Max/Team của mình, qua plugin chính thức `claude-subscription-directsdk`.
2. **Giao diện Claude**: skin `claude-dark` (xám trung tính, accent cam đất) và 6 plugin UI nhỏ cho Hermes Desktop.
3. **Claude Switcher**: icon ở khay hệ thống để xem hạn mức và đổi qua lại giữa nhiều tài khoản Claude. Hermes đổi theo ngay, không cần khởi động lại.
4. **Icon Switcher**: đổi icon của Hermes trên taskbar, chọn từ 70 icon hoặc ảnh của mình.

Trả lời mình bằng tiếng Việt. Xong bước nào thì kiểm tra bằng output thật rồi mới sang bước sau. Các lệnh dưới đây là PowerShell; nếu terminal của bạn là Git Bash thì gọi qua `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command '...'` (nháy đơn, để `$env:` không bị bash thay mất).

Giới hạn: không đọc, không in token hay mật khẩu; phần đăng nhập để mình tự làm. Đổi cấu hình Hermes bằng `hermes config set`, không sửa tay `config.yaml`.

## Bước 0: tải repo

Không cần git:

```powershell
$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest -UseBasicParsing https://github.com/RectorPh/hermes-claude-ui/archive/refs/heads/main.zip -OutFile "$env:TEMP\hermes-claude-ui.zip"
Expand-Archive "$env:TEMP\hermes-claude-ui.zip" $env:USERPROFILE -Force
Set-Location "$env:USERPROFILE\hermes-claude-ui-main"
```

Xong khi thấy `install.ps1` và `claude-switcher-windows\ClaudeSwitcher.ps1`. Các lệnh sau chạy trong thư mục này.

## Bước 1: Hermes và Claude Code

- Hermes: `hermes --version`. Không thấy lệnh thì thử `& "$env:LOCALAPPDATA\hermes\bin\hermes.exe" --version` (terminal mở trước khi cài chưa có PATH mới). Chưa cài Hermes thì dừng và chỉ mình tải ở https://hermes-agent.nousresearch.com.
- Claude Code: `claude --version`. Chưa có thì cài: `irm https://claude.ai/install.ps1 | iex`. Có rồi thì `claude update`.
- Đăng nhập: `claude auth status`. Nếu `loggedIn` là `false`, nhờ mình mở PowerShell và chạy `claude auth login`.

Xong khi `claude auth status` báo `"loggedIn": true`.

## Bước 2: plugin Claude cho Hermes

```powershell
hermes plugins install claude-subscription-directsdk --enable
```

Sau đó nhờ mình thoát hẳn Hermes, mở lại, và chọn trong bộ chọn model: provider **Claude Subscription DirectSDK**, model Opus mới nhất. Nếu bạn chính là Hermes thì làm bước 3 và 4 trước rồi mới nhờ, vì thoát app là mất phiên này.

Xong khi mình gửi một câu bằng model đó và có trả lời.

## Bước 3: giao diện Claude

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File install.ps1 -Skip excalidraw
```

Script tự sao lưu file cũ vào `%LOCALAPPDATA%\hermes\backups` rồi đặt skin `claude-dark`. Muốn bản sáng thì thêm `-Skin claude-light`. Muốn gỡ thì thêm `-Uninstall`. Bỏ `-Skip excalidraw` nếu mình muốn vẽ sơ đồ Excalidraw ngay trong chat.

Kiểm tra:
- `hermes config get display.skin` in ra `claude-dark`.
- `%LOCALAPPDATA%\hermes\desktop-plugins` có `claude-theme`, `btw-sidebar`, `scroll-hold`, `composer-click-focus`, `resume-shortcut`, `hide-composer-placeholder`.

App desktop tự đổi màu theo skin. Nếu chưa đổi, nhờ mình vào Settings → Appearance chọn **claude-dark**, chế độ Dark. Nếu thiếu plugin, nhờ mình bấm Ctrl+K → **Reload desktop plugins**.

Các plugin làm gì, để giải thích lại cho mình:
- `claude-theme`: thêm theme **Claude** có cả bản sáng và tối trong Settings → Appearance.
- `btw-sidebar`: hiện câu hỏi `/btw` ở sidebar.
- `scroll-hold`: đang đọc tin cũ thì chat không tự nhảy xuống cuối.
- `composer-click-focus`: ô nhập chỉ nhận con trỏ khi mình bấm hoặc gõ.
- `resume-shortcut`: Ctrl+E mở bộ chuyển session.
- `hide-composer-placeholder`: ẩn chữ gợi ý trong ô nhập trống.

## Bước 4: Claude Switcher

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File claude-switcher-windows\ClaudeSwitcher.ps1 -Install -Quiet
```

App nằm ở `%LOCALAPPDATA%\ClaudeSwitcher`, tự chạy cùng Windows. Nếu cách này bị chặn, nhờ mình double-click `claude-switcher-windows\ClaudeSwitcher-Setup.cmd` (Windows cảnh báo thì chọn More info → Run anyway).

Kiểm tra:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\ClaudeSwitcher\ClaudeSwitcher.ps1" -Cmd list -Usage
```

JSON phải có `"ok": true`, `"hermes": true`, và tài khoản `default` với `"loggedIn": true`. `"hermes": false` nghĩa là Switcher không tìm thấy lệnh `hermes`: xem lại bước 1.

Rồi thử đường nối sang Hermes:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\ClaudeSwitcher\ClaudeSwitcher.ps1" -Cmd switch -Name default
hermes config get plugins.entries.claude-subscription-directsdk-experimental.settings.claude_config_dir
```

Lệnh thứ hai phải in ra thư mục `.claude` của mình.

Nếu Hermes vẫn dùng tài khoản cũ sau khi đổi, xem `%LOCALAPPDATA%\hermes\.env` có dòng `CLAUDE_CODE_OAUTH_TOKEN` không (chỉ kiểm tra tên biến, không in giá trị). Token đó thắng mọi lựa chọn của Switcher; hỏi mình trước khi bỏ.

Chỉ mình cách dùng:
- Icon hai vòng tròn ở góc phải taskbar, có thể nằm trong mũi tên `^`: vòng ngoài là hạn mức 5 giờ, vòng trong là hạn mức tuần.
- Thêm tài khoản: bấm icon → **+ Thêm tài khoản** → đặt tên ngắn, ví dụ `work` → đăng nhập ở cửa sổ vừa mở.
- Đổi tài khoản: bấm **Dùng**. Hermes đổi ngay từ tin nhắn tiếp theo; terminal và VS Code thì phải mở mới.
- **Tự đổi tài khoản khi đạt 95%** đang tắt; bật lên nếu mình có từ hai tài khoản.

## Bước 5: icon của Hermes

Làm bước này khi Hermes đã cài và đã mở ít nhất một lần.

```powershell
$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest -UseBasicParsing https://github.com/RectorPh/hermes-icon-switcher/archive/refs/heads/main.zip -OutFile "$env:TEMP\hermes-icon-switcher.zip"
Expand-Archive "$env:TEMP\hermes-icon-switcher.zip" $env:USERPROFILE -Force
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\hermes-icon-switcher-main\install.ps1"
```

Kiểm tra: output có `watcher running, icon: custom apollo-sun-mono`. Hermes đang mở thì icon trên taskbar đổi sau một hai giây; nhờ mình nhìn xác nhận.

Chỉ mình cách dùng: Ctrl+K → gõ `icon` → **Đổi icon Hermes…**, rồi bấm một icon hoặc **Chọn ảnh từ máy…**. Nếu mình đã ghim Hermes vào taskbar thì nhắc mình bỏ ghim, vì ô đã ghim giữ icon gốc.

## Xong thì báo mình

Bảng ngắn: mỗi bước đã làm gì, output nào chứng minh, và những gì mình còn phải tự bấm.
