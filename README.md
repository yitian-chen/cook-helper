# 灶边 · Cook Helper

Python 自建 Agent loop + React 厨房助手 v5。默认推理模型为 qwen3.8-flash，使用 OpenAI 格式的 chat completions 和原生工具调用。

## 树莓派桌面客户端

构建前端后运行 `python3 desktop/launcher.py --install`，从应用菜单或桌面打开「灶边」。客户端会自动启动本地服务或复用已有服务。[安装和运行说明](desktop/README.md)

## 本地启动

需要 Python 3.11+、Node.js 20.19+。在 cook-helper 根目录执行：

    cp .env.example .env
    # 填写 API_KEY 和 API_URL
    ./scripts/dev.sh

已有 docs/.env 时不必复制。配置优先级：环境变量 > 根目录 .env > docs/.env。API_URL 可填写 API 根地址（例如 https://provider.example/v1）或完整 chat/completions 地址。密钥仅由后端读取。

打开 http://127.0.0.1:8000 ，接口文档位于 http://127.0.0.1:8000/docs 。启动脚本首次安装依赖、构建前端并启动后端。开发前端热更新：后端启动后另开终端执行 npm --prefix frontend run dev。

离线演示：设置 REASONING_PROVIDER=mock，界面会明确标注；默认使用真实 API，不在调用失败时自动切换到模拟模式。

## 当前能力

点击「打开摄像头」拍摄食材，确认照片后会上传并识别。摄像头需要本机地址或 HTTPS。也可以告诉助手可用食材，系统会按人数搭配一套餐单。两人默认一主菜、一配菜和主食。可以说明“不吃主食”“想喝汤”，或用卡片和聊天替换一道菜。整餐按食材合并用量并扣除一次库存，已知存在但重量不明确的食材保留份量参考。助手根据工具结果给出购物建议和营养估算。缺少营养数据时显示未计入项。

点击「食材已备齐」或在对话中确认后，首次填写厨房配置，注明下厨人数、灶眼、锅具和设备数量。助手根据菜谱预设的操作时长、依赖及资源占用生成相对时间线。时间是估算值，大份量、火力和锅具大小会影响实际耗时。缺电饭锅时可使用汤锅煮饭。按时间线勾选完成的步骤，刷新后会恢复当前菜单、对话和进度。换菜、调整份量或厨房配置后会重新排程。

独立菜谱在 data/recipes，基础白米饭与 100 道菜的预设操作在 data/cooking_steps.yaml。v2 状态存放在原 SQLite 数据库的独立记录中，更新使用版本检查。前端通过 /api/v2/current 恢复，通过 /api/v2/turn 发送对话及菜单操作，/api/v2/kitchen 和 /api/v2/progress 保存厨房配置和步骤进度。

菜谱包含 92 道中餐和 8 道西餐。每道菜谱都有菜系 `cuisine` 和餐桌角色 `course`。菜系包括家常中餐、川菜、江浙菜、东北菜、鲁菜、粤菜和西餐。角色包括主菜、配菜、汤羹、主食和甜品。`tags` 记录家常、快手、辣味、酸甜等特征，其中快手指 20 分钟内。分类随匹配结果返回，留给后续偏好打分使用。部分新增食材尚无可用的营养参考值，估算时会列出未计入项。

## 视频教程

启动后，有视频的菜谱会显示「视频教程」。选菜和烹饪时都可以打开，点击节点即可跳到对应片段。

- 默认从项目旁边的 `../videos` 读取原片。若素材在别处，可以在启动环境或项目 `.env` 设置 `COOK_TUTORIAL_VIDEO_DIR`。视频文件名须与 `data/tutorials.yaml` 中的配置一致，视频和标注都就绪后才显示入口。
- 打开教程会自动启动手势识别。授权摄像头后，张开手掌继续播放，握拳暂停，拇指和食指捏合、至少伸直一根其他手指后，左右移动可以拖动进度。识别在浏览器本地运行，教程最多每秒识别 12 次，摄像头画面在后台处理。摄像头需要本机地址或 HTTPS，普通播放控件始终可用。
- 在树莓派启用实体按键后，打开带章节的教程，按住语音键说「上一步」或「下一步」，松开后识别并跳转。主页按住同一键可以语音补充食材。授权麦克风并安装本地模型后，使用树莓派本机离线识别。教程初始音量为 60%。
- 配好 GPIO 访问权限并在后端 Python 环境中安装 GPIO Zero 和 lgpio 后，用 `COOK_GPIO_BUTTONS=1` 启用实体按键。物理 11 脚（BCM 17）是语音，13 脚（BCM 27）是播放／暂停，15 脚（BCM 22）是快退 15 秒，16 脚（BCM 23）是快进 15 秒。默认使用内部上拉，按下为低电平。高电平触发的模块可以把对应 BCM 编号填入 `COOK_GPIO_ACTIVE_HIGH`，多个编号用逗号分隔。
- 随课程提供的原片使用 HEVC。若目标浏览器无法播放，可用 FFmpeg 将素材转为 H.264，并将 `COOK_TUTORIAL_VIDEO_DIR` 指向转换后的目录，保留原文件名和时长。

## 树莓派离线语音

在已安装后端依赖的虚拟环境中安装 `vosk==0.3.45`。从 [Vosk 模型列表](https://alphacephei.com/vosk/models) 下载 `vosk-model-small-cn-0.22.zip`，解压到运行目录（默认 `runtime/models/vosk-model-small-cn-0.22`）。自定义模型路径可通过 `COOK_LOCAL_ASR_MODEL` 设置。重启后，工作台和教程会优先使用该本机模型，录音通过同源接口在本机处理。未安装模型的设备继续使用浏览器自带语音识别。

## 检查

    PYTHONPATH=backend .venv/bin/python scripts/check_llm.py
    PYTHONPATH=backend .venv/bin/python scripts/check_vision.py
    PYTHONPATH=backend .venv/bin/pytest backend/tests -q
    npm --prefix frontend run build

check_llm 会产生少量真实 API 调用，验证文本、工具调用和工具结果回传。后端测试使用隔离的临时数据库和 mock。

## 运行与开发约定

当前为单用户本地应用，默认仅监听本机，无登录鉴权。SQLite 与压缩、清除元数据后的上传图片保存在 runtime，不提交 Git。服务重启时未完成任务会标记失败，可重新创建。取消后已发出的 API 请求可能仍完成，但不会覆盖取消状态。

当前开发分支为 `version/v5`，按可验证的开发阶段分次提交。

详见 [实施计划](docs/IMPLEMENTATION_PLAN.md) 和 [验证记录](docs/MVP_VALIDATION.md)。

## 视觉配置

默认复用推理模型地址和密钥，可独立配置 VISION_API_KEY、VISION_BASE_URL、VISION_MODEL、VISION_PROVIDER。未设置时分别继承推理配置。修改代码或配置后，停止原服务并重新运行 ./scripts/dev.sh，刷新页面后重新上传图片；旧任务保留原先结果。

视觉功能验证见 [P2 验证记录](docs/VISION_VALIDATION.md)。


## TODO
- 优化前端页面，使其更易读
- 食材添加的bug
- 烹饪时间线要以流程图的形式，现在太细节了
- 采购清单和营养的prompt优化
- 语音合进来
- 完成的提示音
- 换菜时加载太久
- 改成客户端