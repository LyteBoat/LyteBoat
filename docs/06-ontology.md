# 本体：用代码声明业务，由引擎取数、判规则、办理

> **读者**：要在 lyteboat 上写本体领域的人，和要让 agent 用本体的人。
>
> **范围**：本文写领域怎么声明、引擎检查什么、agent 拿到的三个工具、一件事从核对到回执怎么走、服务的配置，以及命令行。agent 本身怎么写见 [03-agent-development.md](03-agent-development.md)，术语见 [01 §7.3](01-architecture.md#73-术语表)。
>
> **来源**：引擎从 lyteboat-nano 移植，逻辑和给模型的文字相同，声明的写法换成了 TypeScript。两边的差别集中写在[第 10 节](#10-和-lyteboat-nano-不同的地方)。

本体是一套用代码声明业务的引擎。领域把对象、关系、规则、计算和动作写成声明，引擎在启动时编译并检查它们。agent 在声明里写上领域名，就得到系统提示词里的一节业务目录和三个固定工具。取数、判规则、等用户确认、提交、记回执都由引擎做，不调用模型。宿主在组合里加一行 `@lyteboat/ontology` 并配上本体根目录，本体就启用了。`lyteboat serve` 这些模式的组合里已经有这一行，启动时用 `--ontology <目录>` 给出本体根目录即可（[第 9 节](#9-命令行)）。

仓库里的示例是订单领域 `examples/ontology/order` 和用它的订单助手 `examples/ontology-agents/order-desk`。本文的代码片段都取自订单领域。

---

## 1. 本体是什么

本体把「业务是什么」和「模型怎么说」分开：业务写成代码，模型只负责听懂用户、挑入口、转述结果。

一个领域能声明八种东西：

| 声明 | 是什么 |
|---|---|
| 对象 | 业务里的一种东西，比如订单。字段是一个 zod 模型，`id` 是主键 |
| 关系 | 从一种对象到另一种对象的连线，一对一或一对多 |
| 规则 | 对一个对象下结论的纯函数：通过、拒绝，或者因为缺数据而未知 |
| 计算 | 从一个对象算出一个值的纯函数 |
| 动作 | 对一个对象办一件事：填什么、要过哪些规则、要不要用户确认、怎么提交 |
| 数据源 | 一种对象的只读取数入口 |
| 业务接口 | 业务系统的写入口，只有动作的提交函数拿得到 |
| 业务字典 | 业务定好的一个值，比如包邮门槛 |

`ontology` 服务启动时读本体根目录下的每个领域，把声明编译成一张内存图，再跑一遍静态检查。检查出错误时服务拒绝启动。

声明了领域的 agent 得到两样东西。一样是系统提示词里的一节 `lyteboat:ontology`，内容是这些领域的目录和工具用法。另一样是三个工具：`ontology_discover` 搜入口，`ontology_query` 查数和判规则，`ontology_execute` 办动作。工具只看得到 agent 声明的领域。

模型做不了的事有三件。它读不到没经过守卫规则的对象，改不了规则的结论，也不能替用户确认一笔办理。这些都在引擎里，模型拿到的只是结果。

## 2. 目录和包

本体根目录下一个子目录是一个领域，领域名就是目录名。订单领域的目录是这样：

```
examples/ontology/            本体根
  order/                      领域 order
    package.json
    tsconfig.json
    src/
      index.ts                领域的根模块
      objects/                对象和关系
      rules/                  规则
      calculations/           计算
      actions/                动作
      providers/              数据源
      gateways/               业务接口
      business-dictionary/    业务字典
    tests/                    测试，不会被导入
    lib/                      构建产物
```

`src/` 下的子目录怎么分由领域自己定，引擎不看目录名，只看每个模块导出了什么。

**根模块。** `src/index.ts` 让一个目录成为领域。它默认导出 `ontologyDomain({ label, description })`，目录的领域标题用这两个字段：

```ts
import { ontologyDomain } from '@lyteboat/ontology'

export default ontologyDomain({ label: '订单', description: '虚构网店的订单领域：订单、包裹、能不能取消、取消订单。' })
```

目录里有源码却没有 `src/index.ts`，检查报 E000。

**`src/` 下只放声明。** 引擎会导入 `src/` 下的每个文件，文件顶层的代码都会执行。声明要写在模块顶层，写成 `export const 名字 = ontology…(…)`。

**从哪里导入。** TypeScript 文件从构建出的 `lib/` 导入：`src/rules/order.ts` 对应 `lib/rules/order.js`。JavaScript 文件直接导入。所以 TypeScript 写的领域要先构建，没构建时检查报 E000。一个模块在一个进程里只导入一次，改了源码要重启进程才生效。

**测试。** 测试放在领域目录的 `tests/` 下，或者写成 `*.spec.ts`、`*.test.ts`。`src/` 里名叫 `tests` 的目录和这两种文件名的文件也不会被导入。测试虽然不导入，代码图会扫到它们，检查靠这个判断一条规则有没有测试（W101）。

**跨领域引用。** 一个领域要用另一个领域的声明，用相对路径导入。

**包。** 领域是一个普通的工作区包，依赖 `@lyteboat/ontology` 和 `zod`。agent 不导入领域的代码，只在声明里写领域名，所以几个 agent 可以共用一个领域。

## 3. 声明写法

每个声明函数只给返回值打一个标记，不写全局登记表。一项声明的名字就是模块导出它时用的名字，它的节点 ID 是「领域名.导出名」，比如 `order.no_parcel_shipped`。关系的 ID 是「对象 ID.关系名」，比如 `order.Order.parcels`。

带中文名的声明都有三个字段：`label` 是模型认它用的中文名，`description` 是目录里显示的一句说明，`aliases` 是别名。

### 3.1 对象和关系：`ontologyObject`、`ontologyLink`

对象的字段是一个 zod 模型，关系写在旁边的 `links` 里：

```ts
const orderFields = z.object({
  id: z.string().describe('订单号'),
  buyer_id: z.string().describe('买家'),
  item: z.string().describe('商品'),
  quantity: z.int().describe('数量'),
  unit_price: z.number().describe('单价'),
  status: z.string().describe('状态'),
})

export const Order = ontologyObject({
  label: '订单',
  aliases: ['单子'],
  description: '网店里的一笔订单。',
  idLabel: '订单号',
  fields: orderFields,
  links: { parcels: ontologyLink<ParcelFields>('Parcel', { many: true }) },
})
```

- `fields`：对象的字段，`id` 是主键。
- `links`：对象的关系，键是关系名。`ontologyLink` 的第一个参数是目标对象在同一领域里的导出名，也可以写成返回目标对象的函数。`{ many: true }` 是一对多，不写是一对一。
- `idLabel`：业务里怎么称呼这种对象的编号。目录用它告诉模型 `subject_id` 填什么。
- `public: true`：谁都能读，不需要守卫规则。
- `internal: true`：模型经工具看不到它。`public` 和 `internal` 不能同时写。

### 3.2 规则：`ontologyRule`

规则是一个纯函数，拿到它要的事实，返回结论：

```ts
export const no_parcel_shipped = ontologyRule({
  on: Order,
  label: '没有已发货的包裹',
  description: '订单只要有一个包裹已经发货，就不能直接取消。',
  requires: [order_still_open],
  facts: { parcels: Order.links.parcels },
  decide: ({ parcels }) => {
    const shipped = parcels.filter(parcel => parcel.shipped).map(parcel => parcel.id)
    return shipped.length > 0 ? reject(`包裹 ${shipped.join('、')} 已发货`) : accept('', { notice: '取消以后货款原路退回，一般三个工作日到账' })
  },
})
```

- `on`：规则判的是哪种对象。
- `facts`：规则要的事实，见 [3.7](#37-facts事实从哪来)。
- `decide`：拿到事实后下结论，返回 `accept()`、`reject(原因)` 或 `unknown(原因)`。通过的规则可以带一句给用户的提醒 `notice`。`decide` 不能写成 async 函数，声明时就会抛错。
- `requires`：先判这些规则，它们挂在同一个对象上。其中一条没通过，它的结论就是本规则的结论。
- `guard: true`：守卫规则，见 [3.8](#38-守卫规则和内部节点)。
- `internal: true`：模型看不到这条规则，动作照样要过它。

`unknown` 用在缺数据、下不了结论的时候。订单领域里，包裹没有所在的订单时，守卫规则返回 `unknown('包裹没有所在的订单', { missing: ['order'] })`。

### 3.3 计算：`ontologyCalculation`

计算也是纯函数，返回算出的值：

```ts
export const shipping_fee = ontologyCalculation({
  on: Order,
  label: '运费',
  description: '订单金额达到包邮门槛免运费，否则收 8 元。',
  facts: { order_total, free_shipping_floor: FREE_SHIPPING_FLOOR },
  compute: ({ order_total: orderTotal, free_shipping_floor: freeShippingFloor }): number => (orderTotal >= freeShippingFloor ? 0 : 8),
})
```

这条计算读了另一条计算 `order_total` 和业务字典 `FREE_SHIPPING_FLOOR`。算不出来时返回 `unknown(原因)`。`compute` 同样不能是 async 函数。

### 3.4 动作：`ontologyAction`

动作声明填什么、要过哪些规则、怎么提交：

```ts
export const CancelOrder = ontologyAction({
  on: Order,
  label: '取消订单',
  aliases: ['撤单', '退单'],
  description: '取消一笔还没有包裹发货的订单。',
  requires: [no_parcel_shipped],
  confirm: true,
  fields: z.strictObject({ reason: z.string().default('').describe('取消原因') }),
  facts: { order: Order, gateway: OrderGateway, key: ontologyIdempotencyKey },
  submit: async ({ reason }, { order, gateway, key }) => {
    const cancelRef = await gateway.cancel(order.id, reason, key)
    return { ref: cancelRef, summary: `订单 ${order.id} 已取消，取消单号 ${cancelRef}`, changes: [`订单 ${order.id} 的状态改为已取消`] }
  },
})
```

- `fields`：调用方要填的输入，一个严格的 zod 对象。每个字段用 `.describe()` 写说明，目录靠它告诉模型填什么。
- `requires`：办之前要过的规则。守卫规则不用列，引擎自己先判。
- `confirm: true`：提交后要用户在页面上确认，引擎才真的办。
- `submit`：经业务接口写业务系统，返回回执 `{ ref, summary, changes }`。业务系统明确说不行时抛 `OntologySubmitRefused`，这笔办理记为 `failed`。抛别的错，或者没返回回执，记为 `uncertain`。

字段可以按编号引用对象。取消包裹的动作这样写：

```ts
fields: z.strictObject({
  parcels: z.array(ontologyRef(Parcel)).min(1).describe('要取消的包裹'),
  reason: z.string().default('').describe('取消原因'),
}),
```

调用方填包裹号，引擎经包裹的数据源取出对象，判过它的守卫规则，提交函数拿到的就是包裹本身。引用只能写在最外层的字段上，写法有三种：`ontologyRef(X)`、`ontologyRef(X).optional()`、`z.array(ontologyRef(X))`。`requires` 里挂在被引用对象类型上的规则，对每个被引用的对象各判一次。

### 3.5 数据源和业务接口：`ontologyProvider`、`ontologyGateway`

数据源是一个类，只读。引擎用无参构造函数建一个实例：

```ts
export const DemoOrderSource = ontologyProvider({ serves: Order, label: '订单数据源', description: '从示例数据里取订单和它们的包裹。' }, class {
  async get(ids: readonly string[]): Promise<Record<string, OrderFields>> {
    return Object.fromEntries(DEMO_ORDERS.filter(order => ids.includes(order.id)).map(order => [order.id, order]))
  }

  async find(text: string): Promise<OrderFields[]> {
    return DEMO_ORDERS.filter(order => order.item.includes(text))
  }

  async link_parcels(subjects: readonly OrderFields[]): Promise<Record<string, ParcelFields[]>> {
    return Object.fromEntries(
      subjects
        .filter(order => !DEMO_ORDER_IDS_WITHOUT_PARCEL_DATA.has(order.id))
        .map(order => [order.id, DEMO_PARCELS.filter(parcel => parcel.order_id === order.id)]),
    )
  }
})
```

方法名是固定的：

| 方法 | 做什么 | 返回 |
|---|---|---|
| `get(ids)` | 按主键批量取对象 | 主键到对象的表。缺的键，或者值是 `null`，算没取到 |
| `find(text)` | 按用户说的名称找对象，可选 | 匹配的对象，最像的排前面。有这个方法，目录才给对象标上 find |
| `link_<关系名>(subjects)` | 为一批对象取一条关系 | 主键到另一头对象的表。缺的键算没取到。一对多里空列表是「没有」，`null` 是「没取到」；一对一里 `null` 是「另一头没有对象」 |

一种对象只能有一个数据源。「没取到」和「没有」是两回事：没取到的结果是 `unknown`，引擎不会把它当成没有。

要用当前用户的方法在 `actorMethods` 里列出，引擎把当前用户作为最后一个参数传进去。买家的数据源这样写：`actorMethods: ['get']`。引擎不知道当前用户是谁时不调这些方法，对应的事实算没取到。

业务接口同样是一个类，由 `ontologyGateway({ label, description }, class { … })` 声明，方法名自己定。只有动作的提交函数能在 `facts` 里要它。

### 3.6 业务字典：`ontologyBusinessDictionary`

业务字典是业务定好的一个值：

```ts
export const FREE_SHIPPING_FLOOR = ontologyBusinessDictionary(99, { label: '包邮门槛', unit: '元' })
```

- `unit`：单位。
- `bounds: [下限, 上限]`：值必须落在这个范围里，两端都算在内，超出报 E010。
- `aliases`、`internal`：同其他声明。

目录不列业务字典。模型先用 `ontology_discover` 搜到它的 ID，再用 `ontology_query` 读值。

### 3.7 `facts`：事实从哪来

规则、计算和提交函数自己不取数。它们在 `facts` 里写明要什么，引擎取好后按同样的键传进来。每个键指向一个来源：

| 写法 | 拿到什么 | 谁能用 |
|---|---|---|
| 所属对象，如 `Order` | 这个对象 | 规则、计算、动作 |
| 对象的关系，如 `Order.links.parcels` | 一对多是对象数组，一对一是对象或 `null` | 规则、计算、动作 |
| 挂在同一对象上的计算，如 `order_total` | 算出的值 | 规则、计算、动作 |
| 本领域的业务字典，如 `FREE_SHIPPING_FLOOR` | 声明的值 | 规则、计算、动作 |
| `ontologyParams(zod 模型)` | 调用方填的输入，先按模型校验 | 规则、计算 |
| `ontologyActor` | 当前用户 `{ userId, sessionId, context }` | 规则、计算、动作 |
| 业务接口，如 `OrderGateway` | 业务接口的实例 | 动作 |
| `ontologyIdempotencyKey` | 这笔办理的幂等键 | 动作 |
| `ontologyOptional(上面任一种)` | 取不到时是 `undefined`，函数照常运行 | 规则、计算、动作 |

事实取不到时，函数不会被调用，结论是 `unknown`，`missing` 里列出缺的事实。包在 `ontologyOptional` 里的事实除外。

动作不能用 `ontologyParams`，它的输入写在 `fields` 里。动作 `requires` 的规则要了输入时，动作要有同名、同类型的字段。订单领域里，规则 `parcels_belong_to_order` 用 `ontologyParams` 要 `parcels`，动作 `CancelParcels` 的 `fields` 里就有同名的 `parcels`。

键名可以自己取，但对象、关系、计算和业务字典的名字不能占用 `params`、`key`、`actor` 这三个保留名（E011）。

### 3.8 守卫规则和内部节点

守卫规则管谁能读和办一个对象。写了 `guard: true` 的规则，引擎在读这个对象、读它的关系、算它的计算、判它的规则、办它的动作之前都会先判一遍。没通过时结果是 `forbidden`，只带原因，不带对象的任何内容。

```ts
export const order_owned_by_actor = ontologyRule({
  on: Order,
  label: '只能看和办自己的订单',
  description: '订单的买家要和登录用户对得上。',
  guard: true,
  facts: { order: Order, actor: ontologyActor },
  decide: ({ order, actor }) => (order.buyer_id === actor.userId ? accept() : reject('不能看别人的订单')),
})
```

守卫规则由引擎自动判，没有调用方给它输入，所以它不能用 `ontologyParams`（E004）。

每个对象都要交代谁能读，三选一：写一条守卫规则，写 `public: true`，或者写 `internal: true`。三样都没有时谁都能读，检查报 W103。

`internal: true` 的节点对模型不存在。目录不列它，搜索搜不到它，查询它得到「目录里没有」，结果里也不出现它的名字。引擎内部照常用它：动作 `requires` 的内部规则照样判，它的原因照样写进 `reason`。agent 自己的代码查本体时看得到内部节点（[第 7 节](#7-agent-怎么用)）。

## 4. 检查

`ontology` 服务每次启动都检查整个本体。有错误（E）时服务拒绝启动，警告（W）只报告。每条发现带文件、行号和一句改法。

| 码 | 查什么 |
|---|---|
| E000 | 领域载入失败：TypeScript 文件没有构建，模块导入时抛错，或者目录里有源码却没有 `src/index.ts` |
| E001 | 同一个领域里，一个名字声明了两次 |
| E002 | 关系指向的对象类型没有登记。目标要用 `ontologyObject` 声明并导出，并且在同一个领域 |
| E003 | 要读的数据没有着落：对象没有数据源，数据源没有 `get`，要读的关系没有 `link_<关系名>`，或者一种对象有不止一个数据源 |
| E004 | 事实或输入对不上：`facts` 的某个键找不到来源；守卫规则要了调用方的输入；入口和它依赖的计算、规则里同名的输入类型不一致，或者动作缺了规则要的字段；对象引用的写法用不了 |
| E005 | 循环依赖：计算互相读，或者规则的 `requires` 绕成圈 |
| E006 | `requires` 写错：里面有一项不是登记过的规则，或者那条规则判的是别的对象。规则只能 `requires` 同一对象上的规则；动作 `requires` 的规则要挂在主对象上，或者挂在动作字段引用的对象类型上 |
| E007 | 代码不纯：规则或计算的代码用到了数据源、业务接口或网络库；数据源的代码用到了业务接口。沿调用和引用往下查 5 层 |
| E008 | 动作在 `facts` 里要的业务接口没有登记 |
| E009 | 声明在扫描到的源码里找不到定义。声明要写在模块顶层，写成 `export const 名字 = ontology…(…)` |
| E010 | 业务字典的数值不在 `bounds` 里 |
| E011 | 名字撞了引擎保留的事实名 `params`、`key`、`actor`。对象按导出名的小写下划线形式算，关系按关系名，计算按导出名，业务字典按导出名的小写 |
| W101 | 规则没有测试：代码图里没有一条测试在三层调用和引用之内到达它 |
| W102 | 对象、动作、计算或规则缺中文名或说明；领域的根模块缺 `label` 或 `description` |
| W103 | 对象没有交代谁能读：没有守卫规则，也没写 `public: true` 或 `internal: true` |
| W104 | 规则、计算或动作的输入里有字段没写说明 |
| W105 | 规则或计算调用了本体根目录外的函数，检查看不到它里面做什么。Node 内置模块、`@lyteboat/ontology`、`@lyteboat/contracts` 和 `zod` 除外 |

E007、E009、W101 和 W105 靠代码图。代码图用 TypeScript 的解析器扫本体根目录下的 `.ts`、`.mts`、`.js`、`.mjs` 文件，跳过 `node_modules`、`lib` 和以点开头的目录。

## 5. 三个工具

三个工具对声明了领域的 agent 一直可见。每个结果都有 `status`；查询和办理的结果里的 `next` 是引擎写给模型的下一步，模型照它走。给模型的文本是结果的紧凑 JSON，去掉了 `value_digest`、`observed_at` 这类只供引擎和排错用的字段。

### 5.1 `ontology_discover`：按业务词搜入口

系统提示词的目录里没有合适的入口时才搜。它搜动作、计算、规则、对象和业务字典，不搜内部节点。

| 参数 | 说明 |
|---|---|
| `query`（必填） | 业务词，用空格隔开，不写整句 |

| `status` | 含义 |
|---|---|
| `found` | 有命中。`hits` 里每项有节点的 `node_id`、`kind`、`label`、`description`，以及 `aliases`、`match`（怎么命中的）和 `matched_text` |
| `not_found` | 没有命中，`next` 让模型从目录里按意思挑 |
| `invalid` | 没填 `query` |

### 5.2 `ontology_query`：查、算、判

只读。`target` 是什么，它就做什么：

| `target` | 做什么 | `status` |
|---|---|---|
| 对象的 ID | 读出这个对象 | `found`、`not_found`、`unknown` |
| 「对象 ID.关系名」 | 读出另一头的对象 | `found`、`not_found`、`unknown` |
| 计算的 ID | 算出结果 | `known`、`unknown` |
| 规则的 ID | 判这条规则 | `accept`、`reject`、`unknown` |
| 业务字典的 ID | 读出值和单位 | `known` |
| 对象的 ID，加 `find` | 按名称找对象，交回 `candidates` | `found`、`not_found`、`unknown` |

| 参数 | 说明 |
|---|---|
| `target`（必填） | 对象、计算、规则或业务字典的 ID。读关系时写成「对象 ID.关系名」 |
| `subject_id` | 查的是哪一个对象，填它在业务里的编号。计算、规则和关系填所属对象的编号。读业务字典和用 `find` 时不填 |
| `params` | 计算或规则的输入，键是输入的名字 |
| `find` | 用户说的名称。只有数据源实现了 `find` 的对象能这样找 |

另外三种 `status` 各种 `target` 都可能遇到：

- `forbidden`：守卫规则没通过。结果只有 `reason`。
- `invalid`：目录里没有这个 `target`，它不是查询的入口，或者参数写错了。`params` 不合法时带 `param_errors`，`next` 让模型自己改好再调。
- `unknown`：数据没取到，不代表没有。缺的是调用方的输入时带 `param_errors`，`next` 让模型去问用户；缺的是数据时 `next` 让模型照实告诉用户。

按名称找时，每个候选只带编号和前几个字段，够分辨是哪一个。候选最多 `findLimit` 个，被截断时 `truncated` 为 `true`。别人的对象会被守卫规则滤掉。

### 5.3 `ontology_execute`：办动作

| `mode` | 做什么 |
|---|---|
| `validate` | 只核对，不写台账，不调业务系统 |
| `submit` | 先核对，通过了才建一笔办理。要确认的动作停在等确认，不要确认的当场提交 |
| `status` | 看一笔办理到哪一步了 |
| `cancel` | 取消一笔还在等用户确认的办理 |

| 参数 | 说明 |
|---|---|
| `mode`（必填） | 上面四种之一 |
| `action` | `validate` 和 `submit` 时必填，动作的 ID |
| `subject_id` | `validate` 和 `submit` 时必填，办的是哪一个对象 |
| `params` | 动作的输入，键是输入的名字 |
| `execution_id` | `status` 和 `cancel` 时必填，`submit` 交回的那个 |

结果在每种状态下的键都一样：`action`、`subject_id`、`params`、`mode`、`status`、`reason`、`next`、`notices`、`param_errors`、`rules`、`missing`、`evidence`、`needs_confirmation`、`execution_id`、`receipt`。`rules` 列出判过的每条规则和它的结论，`notices` 是通过的规则带的提醒。

`status` 一共 14 种（`@lyteboat/contracts/ontology` 的 `ONTOLOGY_EXECUTION_STATUSES`）。前 7 种只出现在结果里：

| `status` | 含义 |
|---|---|
| `invalid` | 没有这个动作、这个对象或这笔办理，或者调用的写法不对 |
| `missing_input` | 缺必填的输入，`missing` 和 `param_errors` 里列出是哪几个 |
| `forbidden` | 守卫规则没通过，当前用户不能办这个对象 |
| `rejected` | 有规则拒绝，不能办 |
| `unknown` | 有数据没取到，不等于能办，也不等于不能办 |
| `valid` | 核对通过，可以提交 |
| `disabled` | 宿主没有挂办理台账，这里只能核对，不能提交 |

后 7 种会写进办理台账：

| `status` | 含义 |
|---|---|
| `pending_confirmation` | 等用户在页面上确认 |
| `submitting` | 正在提交 |
| `succeeded` | 办成了，`receipt` 是回执 |
| `failed` | 业务系统明确拒绝，没办成 |
| `uncertain` | 提交函数出错或没交回回执，不知道办没办成 |
| `expired` | 这一笔作废了，要办就重新 `validate` |
| `cancelled` | 这一笔已取消 |

`cancel` 只能取消还在等确认的那一笔。其他状态的办理原样交回，`next` 会说明没有取消成。

## 6. 办一件事怎么走

以取消订单为例。模型只出现在第 2、3、5 步，它看到的每样东西都在会话日志里。

| 步 | 发生什么 | 记在哪 |
|---|---|---|
| 1 装配 | agent 挂载时，它声明的领域生成目录和用法，作为 `lyteboat:ontology` 一节进系统提示词，顺序 440，排在技能那一节（450）前面 | 系统提示词 |
| 2 核对 | 模型调 `ontology_execute` 的 `validate`。引擎经数据源取订单和包裹，先判守卫规则，再判 `requires` 里的规则，交回 `valid` | 工具结果 |
| 3 提交 | 模型调 `submit`。引擎再核对一遍，在台账里建一笔办理，状态 `pending_confirmation`。待确认的内容放在工具结果的 `meta.lyteboat.pendingConfirmation` 上，只给页面读，模型读不到 | 工具结果，办理台账 |
| 4 确认 | 用户在页面上点确认，页面调 `POST /ontology/executions/:id/confirm`。这一步不经过模型。引擎重新取数、重新判，依据没变才调一次提交函数，拿到回执 | 办理台账 |
| 5 回答 | 模型调 `status` 读到回执，照回执回答用户 | 工具结果 |

第 4 步不进会话日志，因为模型没有看到它。模型要知道结果，只能在第 5 步去查，查到的进日志。所以本体没有新增会话事件类型。

**确认时引擎查什么。** 确认按台账里记的用户、会话和提交时的请求上下文重新核对一遍：

- 本体的版本变了，这一笔记为 `expired`，原因是「业务定义更新过，请重新发起」。
- 守卫规则现在不通过，结果是 `forbidden`，这一笔记为 `expired`。
- 规则不再通过，或者取到的数据和提交时不一样，这一笔记为 `expired`。
- 有数据现在取不到，结果是 `unknown`，这一笔留在 `pending_confirmation`，用户可以稍后再确认。
- 都没变，状态改为 `submitting`，引擎调一次提交函数，再按结局记为 `succeeded`、`failed` 或 `uncertain`。

不在等确认的办理原样交回，所以重复确认不会重复提交。

**三条接口。** 它们由 `@lyteboat/chat-api` 提供，和 `/chat` 用同一套鉴权：

| 接口 | 做什么 | 调用方怎么带身份 |
|---|---|---|
| `POST /ontology/executions/:id/confirm` | 确认 | JSON 请求体 `{ agent_id, user_id }` |
| `POST /ontology/executions/:id/cancel` | 取消 | 同上 |
| `GET /ontology/executions/:id` | 看状态 | 查询参数 `agent_id`、`user_id` |

回答是办理的结果，和工具交回的是同一种对象。agent 不存在回 404 `agent_not_found`。agent 没有本体，或者这笔办理不存在、是别人的，回 404 `execution_not_found`。

**幂等。** 重复的调用不会办两次：

- 同一轮请求里，模型用同样的参数重复 `submit`，得到的是同一笔办理，不会再提交。
- 要确认的动作已经有一笔同样的办理在等确认或正在提交时，再 `submit` 交回的还是那一笔。
- 提交函数拿到的幂等键 `ontologyIdempotencyKey` 就是这笔办理的 `execution_id`。
- 结果不明（`uncertain`）的那一笔，用户在后面的请求里用一模一样的参数再 `submit`，引擎接着这一笔重试，幂等键不变，业务系统据此认出是同一笔。参数改了就是另一笔。

办完以后（`succeeded`、`failed`、`expired`、`cancelled`），台账里存的请求上下文会清掉。

## 7. agent 怎么用

agent 在声明里加一个 `ontology` 字段，写上领域名：

```ts
import { lyteboatAgentDef } from '@lyteboat/agent-definition'

export default lyteboatAgentDef({
  agentId: 'order-desk',
  agentName: '订单助手',
  skillRouting: { mode: 'full' },
  ontology: { domains: ['order'] },
})
```

这是订单助手的整份声明。它没有自己的工具，列订单、查订单、取消订单都走三个本体工具。

| 字段 | 值 | 作用 |
|---|---|---|
| `ontology.domains`（必填） | 领域名的数组，至少一个 | agent 用哪些领域。目录只列这些领域，工具只看得到它们 |
| `ontology.presenter` | `host => presenter` | 在工具结果上加卡片、换摘要、写状态 |

**挂载失败的情况。** 声明了领域而宿主没有加载本体，写了本体里没有的领域名，或者 `domains` 是空数组，agent 都挂载失败。命令行启动时没给 `--ontology`，宿主就没有加载本体。

**当前用户。** 当前用户是会话的 owner，也就是 `/chat` 请求的 `user_id`。请求的 `context` 进 `actor.context`，规则、提交函数和数据源从 `ontologyActor` 读它，引擎自己不解释它。没有请求指明 owner 时，引擎不知道当前用户是谁：要用 `ontologyActor` 的规则结论是 `unknown`，`submit` 也回 `unknown`。

**presenter。** presenter 只能在结果上加东西，改不了事实。它实现一个方法 `present(outcome)`，拿到工具名、模型填的参数、模型读到的结果的一份副本和调用的 agent，返回下面几项里的任意几项：

| 返回 | 作用 |
|---|---|
| `cards` | 卡片，放上工具结果的 `meta.lyteboat.cards` |
| `digest` | 换掉给模型读的文本。不给时模型读整份结果 |
| `stateDelta` | 写会话状态，放上 `meta.lyteboat.stateDelta` |
| `concludesTurn` | 用这个结果结束本轮 |

presenter 抛错时，结果按没有 presenter 的样子交回，并记一条 `warn` 日志。卡片画不出来不会丢掉查到的事实。

**agent 自己的代码查本体。** 工具、presenter 和监听里可以直接查本体，不经过模型：

```ts
const read = await host.ontology.query('order.Order', { subjectId: 'SO-1001', actor })
const floor = host.ontology.readBusinessDictionaryValue('order.FREE_SHIPPING_FLOOR')
```

这里的 `actor` 用 `@lyteboat/ontology` 的 `ontologyActorOf(userId, sessionId, context)` 建。不传 `actor` 时，要用当前用户的规则和守卫规则结论是 `unknown`。

- `host.ontology.query(target, { subjectId, params, actor, find })` 和 `ontology_query` 工具做同样的事，返回同一种带 `status` 的结果。
- `host.ontology.readBusinessDictionaryValue(id)` 同步读一项业务字典的值。ID 不在 agent 的领域里，或者不是业务字典，就抛错。

这两个入口看得到内部节点，守卫规则照样判。agent 没有声明 `ontology` 时调用它们会抛错。

**示例放在哪。** 订单助手在 `examples/ontology-agents/order-desk`，不和 `examples/agents` 放在一起。它要和本体根一起起，宿主没有加载本体时它挂不上：

```sh
lyteboat serve --agents ./examples/ontology-agents --ontology ./examples/ontology
```

## 8. 服务和配置

本体由三行组成，都在宿主平面。

**`@lyteboat/ontology`** 发布 `ontology` 服务：编译好的图、检查结果、检索、影响分析，给声明了领域的 agent 装目录和工具，给确认接口提供每个 agent 的办理入口。它注入 `systemPrompt`、`toolPolicy` 和 `requestContext`。

| 配置 | 默认 | 作用 |
|---|---|---|
| `root` | 无 | 本体根目录。不配时不加载本体，声明了领域的 agent 挂载失败 |
| `onError` | `refuse` | `refuse`：检查有错误就拒绝启动。`report`：照常启动，错误留给 `issues()` 读，但没有 agent 能声明领域 |
| `findLimit` | 10 | 按名称找对象最多交回几个候选 |
| `searchLimit` | 10 | 服务的 `search()` 最多列几条 |
| `runRetentionDays` | 90 | 运行记录留几天 |

**`@lyteboat/ontology-store`** 发布 `ontologyStore` 服务，是办理台账：每笔办理一行，从提交到终态。没有这一行时 agent 只能核对，`submit` 回 `disabled`。

**`@lyteboat/ontology-store/runs`** 发布 `ontologyStoreRuns` 服务，是运行记录：引擎每被调用一次记一行，只增不改。核对、提交、确认和查询都记，模型的查询和 agent 代码的查询分开标。记录默认留 90 天，服务启动时清一次，之后每天清一次。没有这一行时不记运行记录，其他功能不受影响。

两个存储服务都建在 `@lyteboat/datasource-sql` 的库上，现在只支持 SQLite，默认文件是 `$LYTEBOAT_HOME/db/lyteboat.sqlite`。表在服务启动时建好并迁移，建不了就启动失败。

组合里的写法：

```yaml
- id: ontology
  name: '@lyteboat/ontology'
  inject: [ontologyStore, ontologyStoreRuns]
  config:
    root: ./examples/ontology

- id: datasource-sql
  name: '@lyteboat/datasource-sql'

- id: ontology-store
  name: '@lyteboat/ontology-store'

- id: ontology-store-runs
  name: '@lyteboat/ontology-store/runs'
```

`root` 写相对路径时，按进程的工作目录解析。

`ontology` 这一行的 `inject` 要列上 `ontologyStore` 和 `ontologyStoreRuns`，让台账和运行记录先于它就绪。agent 在声明领域时取这两个服务，先挂上的 agent 取不到，每次 `submit` 都回 `disabled`。不要台账的组合去掉 `ontology-store`、`ontology-store-runs` 两行和这个 `inject`。

各模式的 bundle 已经写好这几行，`root` 取自 `--ontology`。`serve` 和 `studio` 带台账和运行记录。`eval`、`inspect`、`flywheel` 和 `lyteboat ontology` 不带，动作只能核对。

**Studio。** 顶栏的「山海图」页画出本体的定义和它们之间的关系，数据来自 `GET /api/studio/ontology/page`，任何登录角色都能看。「运行」页签在连线上标出办理和查询的次数，数据来自运行记录；没挂运行记录时接口回 `recording: false`。「校验」页签列出检查的发现。agent 的回答留下等确认的办理时，对话栏在回答下面出确认条，editor 以登录账号的身份确认或取消。Studio 没有加载本体时，这个接口回一份空的图。

## 9. 命令行

`--ontology <目录>` 把本体根目录交给宿主，`lyteboat ontology` 不挂 agent 就能检查和查询本体。

**各模式的 `--ontology`。** `serve`、`eval`、`release`、`inspect`、`studio`、`flywheel` 都接受 `--ontology <目录>`。不给就不加载本体，声明了领域的 agent 挂不上。给了但不是目录，算用法错误。

| 模式 | 台账和运行记录 | 不给 `--ontology` 时，声明了领域的 agent |
|---|---|---|
| `serve` | 带 | 挂不上，serve 不启动并说明原因 |
| `studio` | 带 | 报告为挂载失败 |
| `eval`、`release` | 不带，`submit` 回 `disabled` | 挂不上，不启动并说明原因 |
| `inspect` | 不带 | 挂不上，退出 1 并说明原因 |
| `flywheel` | 不带 | 报告为挂载失败 |

用示例起服务、看订单助手由什么组成：

```sh
lyteboat serve --agents ./examples/ontology-agents --ontology ./examples/ontology
lyteboat inspect --agents ./examples/ontology-agents --ontology ./examples/ontology --agent order-desk
```

**`lyteboat ontology`。** 它编译 `--ontology` 目录下的各领域，再按子命令检查或查询。它只读源码，不挂 agent，不开数据库，不调模型。检查出错误时它照常启动，好把错误打印出来。

| 子命令 | 做什么 | 退出 1 的情况 |
|---|---|---|
| `check` | 列出检查的错误和警告 | 有错误 |
| `build` | 打印版本号、节点数和边数、每个领域各种节点的个数，再报告检查结果 | 有错误 |
| `search <说法>` | 按中文名、别名、ID 或业务用词找节点 | 没找到 |
| `impact <节点 ID>` | 列出改一个节点会牵连的动作、规则和测试，每条写明第几层、经过谁、在哪个文件哪一行 | 没有这个节点 |

| 选项 | 作用 |
|---|---|
| `--ontology <目录>` | 本体根目录，默认 `./ontology`。其下每个带 `src/index.ts` 的子目录是一个领域 |
| `--result <格式>` | `text`（默认）一行一条，制表符分隔，带表头；`json` 是一个 JSON 对象 |
| `-n, --limit <个数>` | 只用于 `search`：最多列出几条。不给时用 `searchLimit` |

`--ontology` 不是目录、目录下没有领域，或者参数不对，退出 2。

```sh
lyteboat ontology check --ontology ./examples/ontology
lyteboat ontology build --ontology ./examples/ontology
lyteboat ontology search 取消订单 --ontology ./examples/ontology
lyteboat ontology impact order.no_parcel_shipped --ontology ./examples/ontology
```

实现在 `lyteboat/bundles/ontology-cli/`，各模式的 `--ontology` 在各 bundle 的 `src/startup.ts` 和 `cordis.patch.yml` 里。

## 10. 和 lyteboat-nano 不同的地方

逻辑照 lyteboat-nano，能声明的东西一样多。目录、用法、工具描述和 `next` 的中文文字和 lyteboat-nano 逐字相同，由 `examples/ontology/order/tests/fixtures/golden/` 的金样比对。金样是 lyteboat-nano 的 Python 引擎对同一个订单领域的回答。

有意不同的地方：

| 哪里 | lyteboat-nano | lyteboat |
|---|---|---|
| 声明写法 | 装饰器、参数名、文档串 | 声明函数、`facts`、`description` |
| 节点名 | 函数名或变量名 | 模块的导出名，ID 的样子不变 |
| 代码图 | 解析 Python 源码 | 用 TypeScript 的解析器解析 TypeScript 源码（`lyteboat/plugins/ontology/src/code-graph/`） |
| E004 | 还查参数的写法和类型标注 | 这几条由 TypeScript 编译器管，E004 只查 `facts` 的来源、守卫规则的输入、输入能不能合并和对象引用 |
| E007 的网络库名单 | Python 的网络库 | Node 的：`node:http`、`node:https`、`node:http2`、`node:net`、`node:tls`、`node:dgram`、`node:dns`、`undici`、`axios`、`got`、`node-fetch`、`ky`、`ws`、`@grpc/grpc-js`，以及全局的 `fetch`、`WebSocket`、`XMLHttpRequest`、`EventSource` |
| 字段类型名 | `str`、`int`、`float`、`bool` | `string`、`integer`、`number`、`boolean`。目录里的中文词不变 |
| 一对一关系另一头没有对象 | 这个事实不出现 | 值是 `null`，规则自己判 |
| 检查给的改法 | 装饰器和 pydantic 的写法 | 声明函数和 zod 的写法 |
| 存储 | 数据库或文件 | 只有 SQLite，没有文件存储 |
| 图的各个版本 | 每个版本存一份 | 不存，台账里只记版本号 |
| 知识检索 | 有一个占位 | 没有。`ontology_discover` 的结果里留着一个恒为空的 `knowledge_sources`，不给模型 |
| 待确认的信息 | 界面事件 | 工具结果的元数据 `meta.lyteboat.pendingConfirmation` |
| 确认接口认谁 | 请求头优先 | 请求体的 `user_id`，和 `/chat` 一致 |
| 给模型的结果文本 | Python 的 JSON 文本，分隔符带空格 | 紧凑 JSON |
| `value_digest` | 对 Python 的规范 JSON 取哈希 | 算法不同，两边的值对不上。它不给模型 |
