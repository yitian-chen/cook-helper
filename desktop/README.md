# 灶边 · 树莓派桌面客户端

在树莓派的图形桌面中使用。客户端通过系统 Chromium 的应用窗口显示本地构建，界面、相机授权和麦克风授权保存在独立的用户配置目录。餐单和烹饪进度仍从项目的 SQLite 数据库读取。

## 首次安装

在装有 Chromium 的 Raspberry Pi OS 上，按[项目说明](../README.md)准备 `.env`、项目的 `.venv`、语音模型和 GPIO 依赖。用日常登录桌面的用户在项目根目录执行以下命令。

```sh
npm --prefix frontend ci
npm --prefix frontend run build
python3 desktop/launcher.py --install
```

已有构建的设备只需最后一条命令。安装程序在应用菜单和已启用的桌面目录创建「灶边」入口。首次打开时按系统提示允许启动，使用拍摄和录音时分别授权。移动项目后请重新运行安装命令。

## 日常使用

双击「灶边」或运行 `python3 desktop/launcher.py`。按 F11 切换全屏，Alt+F4 关闭窗口。重复启动时按 Alt+Tab 可返回已打开的窗口。

启动器检查 `127.0.0.1:8055`。已有提供当前构建的灶边服务时直接复用，否则在空闲端口启动项目后端，关窗时回收自己启动的进程。首次构建前已运行的调试服务需要重启一次，才能挂载 `frontend/dist`。后续更新前端时重新构建并重开客户端即可。

树莓派上会自动启用 GPIO Zero 的 lgpio 驱动。需要关闭实体按键时，可在启动前设置环境变量 `COOK_GPIO_BUTTONS=0`。启动器沿用当前部署的 `runtime/voice-deps`、`runtime/gpio-deps` 和 `runtime/models`，存在 `../videos_h264` 时优先加载该目录。可通过进程环境变量 `COOK_TUTORIAL_VIDEO_DIR` 指定其他视频目录。后端启动记录见 `runtime/backend.log`。
