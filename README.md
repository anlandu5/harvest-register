# Team收菜登记簿

打开清单就能看到谁的菜快熟了。收菜时间按先后排序，倒计时精确到秒。输入填写码即可登记，提交后可用专属链接修改。

<p align="center">
  <img src="./preview-overview.jpg" width="40%" alt="手机端公开清单，按收菜时间排列并显示倒计时">
  &nbsp;
  <img src="./preview-entry.jpg" width="40%" alt="手机端登记表，填写种菜人、蔬菜和收菜时间">
</p>

### 管理后台

管理员可以自定义表单字段，编辑收菜记录，重新生成修改链接，或导出 Excel。以下截图和上方清单均使用示例数据。

![管理后台的收菜记录与管理操作](./preview-admin.jpg)

## 使用

- **查看**　首页分为「待收菜」和「已到期」两栏。每栏自动加载全部记录，按收菜时间从早到晚排列。倒计时归零时，记录自动移到「已到期」栏并显示「可收菜」。
- **登记**　输入填写码后，填写种菜人和收菜时间。默认时间为下个月同一天的同一时刻。下个月没有对应日期时，取该月最后一天。
- **修改**　提交者可保存专属修改链接。持有链接的人可以查看和修改这条记录，包括其中的非公开字段。共用设备上请勿选择记住链接。
- **管理**　进入 `/admin` 后可配置字段类型、选项、必填状态和公开范围，修改填写码和管理密码，编辑记录，重发修改链接，清理到期记录或导出 Excel。重发会让旧链接失效。

## 地区折算价

清单和登记回执同时显示美元和人民币，美元在上。公开的「国家地区」字段用于匹配当地价格，支持中文、英文和地区代码。地区留空时按美国 5 席共 125 美元计算，不会回填或修改登记数据。无法识别的非空地区、缺少必要税率的地区显示「待核对」。

- **原价**　使用 [GPTSub](https://gptsub.linusx.dev/) 的 Team 月付税前单价乘以 5 席。原币价格固定在 `regional-snapshot.json`，运行时不会重新抓取。
- **周期**　按北京时间从到期时刻向前推一个月。上月没有同一天时，取该月最后一天的同一时刻。剩余价值按剩余秒数占本期总秒数的比例折算，最高为整期价格，到期归零。登记时间不参与计算。
- **汇率**　页面每小时检查一次，使用 [Exchange API](https://github.com/fawazahmed0/exchange-api) 的每日汇率。Worker 只向汇率服务请求通用美元汇率表，不发送登记数据。读取失败时使用上一次成功缓存或随仓库提供的备用汇率，并显示汇率日期。

例如，1 月 16 日到期的记录从上年 12 月 16 日起算，共 31 天。美国区剩余 10 天时，折算价为 125 × 10 ÷ 31 ≈ 40.32 美元。

## 与吃菜登记簿配合使用

[Team吃菜登记簿](https://github.com/anlandu5/eat-register) 是可选的配套项目。两个站分别部署，使用各自的 D1 数据库。吃菜站通过 Worker 服务绑定读取待收的菜，校验填写码和管理员会话。管理密码和填写码只在收菜站维护。

- 在本项目的本地配置 `wrangler.toml` 中设置 `EAT_URL`，填入吃菜站的 HTTPS 根网址并重新部署。留空时隐藏跳转入口，收菜登记簿仍可独立使用。
- `GET /harvests?crops=1&offset=0` 按收菜时间分页，返回稳定标识、记录号、收菜时间，以及允许公开的种菜人、国家地区和 Team 类型。此接口不返回邮箱字段、私人备注、填写码或个人修改链接。
- 已部署旧版的用户只需更新收菜站代码并保留原绑定和密钥。不要重新初始化生产数据库。

## 本机运行

使用 Node.js 24.2 或更新版本，无需安装应用依赖。

```sh
node preview.mjs
```

在终端查看本次生成的临时填写码和管理密码。打开[公开清单](http://127.0.0.1:8796/)或[管理后台](http://127.0.0.1:8796/admin)。预览只监听本机，使用内存数据库，停止进程后数据清空。

```sh
node test.mjs
node build.mjs
```

测试自带独立的临时服务，覆盖表单、可见性、日期、地区匹配、按月折算、汇率回退、修改权限、管理会话和导出。构建会生成单文件 `worker.mjs`，请在源文件中修改代码。

## 首次部署

以下步骤使用新建的 Worker 和空数据库。如果账号里已有同名资源，请先换用未占用的名称，并同步修改配置及命令。已有数据库升级前应单独备份和检查表结构。

1. 登录 Cloudflare 并创建 [D1 数据库](https://developers.cloudflare.com/d1/cli-commands/)。

   ```sh
   npx wrangler login
   npx wrangler d1 create harvest-register
   ```

2. 将 `wrangler.toml.example` 复制为 `wrangler.toml`。填入上一步返回的 `database_id`，确认 `database_name` 与数据库名称一致，保留绑定名 `DB`。如果命令已自动创建配置文件，只保留一份有效配置。

3. 生成初始管理密码，创建表并初始化管理员。

   ```sh
   node bootstrap.mjs
   npx wrangler d1 execute harvest-register --remote --file=schema.sql
   npx wrangler d1 execute harvest-register --remote --file=private/init-admin.sql
   ```

   `private/admin-password.txt` 保存初始密码，初始化 SQL 只包含加盐后的密码摘要。脚本拒绝覆盖已有文件，SQL 也不会覆盖已有管理员。请将密码保存到密码管理器，确认登录成功后移除本地初始化文件。

4. 发布 Worker，并在 [Wrangler 的交互提示](https://developers.cloudflare.com/workers/configuration/secrets/)中输入独立的填写码。

   ```sh
   node build.mjs
   npx wrangler deploy
   npx wrangler secret put FILL_CODE
   ```

   打开部署地址的 `/admin`，登录后修改初始密码。再用无痕窗口检查访客可见的字段，并完成一次登记和修改。后台设置的填写码优先于 `FILL_CODE`，之后请在后台更换。

## 源码导航

| 文件 | 职责 |
| --- | --- |
| `index.html`、`garden.svg` | 清单、登记表单、个人修改入口与插画 |
| `admin.html`、`admin.js`、`excel.js` | 管理页面、字段设置和 Excel 导出 |
| `pricing.js`、`regional-snapshot.json` | 地区原价、自然月周期及双币折算 |
| `exchange.js`、`fx-backup.json` | 汇率请求、缓存和离线备用汇率 |
| `shared.js` | 时钟校准、倒计时和动态输入控件 |
| `server.mjs`、`api.js` | HTTP 路由、数据校验、权限和数据库操作 |
| `schema.sql`、`bootstrap.mjs` | 新库表结构与管理员初始化 |
| `build.mjs`、`preview.mjs`、`test.mjs` | 构建、本机预览和集成测试 |

## 数据与隐私

公开清单、公开接口和登记回执会用五个星号遮住邮箱地址中 `@` 前的最后五个字符。用户名不足五个字符时全部遮住，域名保留。数据库、管理后台、导出和凭修改链接打开的编辑表单保留原始邮箱。

公开字段对任何访客可见。请优先使用昵称，避免收集敏感信息。设为非公开的字段仍可由管理员和相应修改链接的持有人查看。导出的表格可能包含非公开字段。

仓库忽略本地部署配置、`private/`、环境文件、数据库和常见导出文件。提交前请检查 `git diff --cached`，不要在源码、截图、Issue 或提交说明中粘贴真实凭据、修改链接或登记数据。
