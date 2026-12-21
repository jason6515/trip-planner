// 灵感库：14 条精选目的地骨架（季节、天数、人均、必去点位、推荐节奏）。
// 这里的内容是人工整理的「参考底稿」，用来给用户一个起点；真正的逐日路线仍由 AI 或用户自己排。
// 坐标是 WGS84 近似值，只用于在地图上大致定位，导航前请以实际位置为准。

const TOPICS = [
    { key: 'all', name: '全部' },
    { key: 'nature', name: '自然风光' },
    { key: 'culture', name: '人文历史' },
    { key: 'food', name: '吃吃喝喝' },
    { key: 'quiet', name: '小众清静' },
    { key: 'snow', name: '看雪看海' },
];

const SPOTS = [
    {
        id: 'xinjiang',
        name: '新疆',
        en: 'XINJIANG',
        sub: '北疆环线 · 草原与雪山',
        emoji: '🏔',
        theme: 't1',
        topic: 'nature',
        region: '新疆',
        days: 7,
        budget: 6800,
        best: '6-10 月 / 12-2 月',
        seasonText: '夏秋最佳',
        blurb: '一天里从雪山草原走到戈壁，路程本身就是风景。',
        highlights: ['赛里木湖一整片不真实的蓝', '独库公路一天过完四季', '大巴扎和巷子里的手抓饭'],
        pois: [
            { name: '天山天池', note: '雪山倒影，索道上山比徒步省时', lat: 43.89, lng: 88.13, cat: 'sight' },
            { name: '新疆国际大巴扎', note: '乌鲁木齐落脚第一站，晚上最热闹', lat: 43.78, lng: 87.62, cat: 'shop' },
            { name: '赛里木湖', note: '环湖一圈约 90 公里，日落在西岸', lat: 44.60, lng: 81.20, cat: 'sight' },
            { name: '那拉提草原', note: '空中草原，早晚光线最好', lat: 43.32, lng: 84.01, cat: 'sight' },
            { name: '独库公路乔尔玛段', note: '6-10 月开放，遇雪临时封路', lat: 43.45, lng: 84.40, cat: 'sight' },
            { name: '交河故城', note: '吐鲁番回程顺路，避开正午', lat: 42.95, lng: 89.06, cat: 'culture' },
        ],
        rhythm: [
            { span: 'D1', text: '抵达乌鲁木齐，市区休整，晚上逛大巴扎' },
            { span: 'D2-D3', text: '往西到赛里木湖，住湖边或精河，第二天进伊犁' },
            { span: 'D4', text: '那拉提草原，傍晚赶去独库公路入口' },
            { span: 'D5-D6', text: '独库公路穿越，回乌鲁木齐' },
            { span: 'D7', text: '天池半天，下午返程' },
        ],
        tips: '南北疆距离太远，7 天只走一条线更舒服；早晚温差 15℃ 以上，外套常备。',
    },
    {
        id: 'chuanxi',
        name: '川西',
        en: 'WEST SICHUAN',
        sub: '四姑娘山 · 稻城亚丁',
        emoji: '⛰',
        theme: 't2',
        topic: 'nature',
        region: '四川',
        days: 6,
        budget: 4200,
        best: '9-11 月',
        seasonText: '秋季最佳',
        blurb: '眼睛先到天堂，海拔再把你拽回现实。',
        highlights: ['亚丁三神山与牛奶海', '新都桥的光影公路', '塔公草原望雅拉雪山'],
        pois: [
            { name: '四姑娘山双桥沟', note: '坐观光车到沟底，慢慢往回走', lat: 31.06, lng: 102.83, cat: 'sight' },
            { name: '丹巴甲居藏寨', note: '半山腰的寨子，清晨有雾', lat: 30.99, lng: 101.89, cat: 'culture' },
            { name: '新都桥', note: '摄影天堂，10 月白杨金黄', lat: 30.05, lng: 101.50, cat: 'sight' },
            { name: '塔公草原', note: '草原尽头是雅拉雪山', lat: 30.30, lng: 101.51, cat: 'sight' },
            { name: '稻城亚丁', note: '长线到牛奶海往返约 6-8 小时', lat: 28.44, lng: 100.33, cat: 'sight' },
        ],
        rhythm: [
            { span: 'D1', text: '成都出发到四姑娘山，住日隆镇' },
            { span: 'D2', text: '双桥沟半天，下午经丹巴到新都桥' },
            { span: 'D3', text: '新都桥—理塘—稻城，全天在路上' },
            { span: 'D4', text: '亚丁景区一整天，长线看牛奶海' },
            { span: 'D5', text: '稻城返新都桥，或直接回康定' },
            { span: 'D6', text: '康定回成都' },
        ],
        tips: '全程海拔 3000 米以上，第一天别洗澡别跑跳；亚丁长线量力而行。',
    },
    {
        id: 'dali',
        name: '大理',
        en: 'DALI',
        sub: '洱海环线 · 苍山脚下',
        emoji: '🌊',
        theme: 't2',
        topic: 'quiet',
        region: '云南',
        days: 4,
        budget: 2600,
        best: '3-5 月 / 9-11 月',
        seasonText: '春秋舒适',
        blurb: '环海一圈，把时间浪费在风里。',
        highlights: ['洱海生态廊道骑行', '喜洲的田野与老院子', '双廊看日落'],
        pois: [
            { name: '大理古城', note: '人民路晚上有市集，白天人少', lat: 25.69, lng: 100.16, cat: 'shop' },
            { name: '洱海生态廊道', note: '才村到喜洲一段最好骑，约 20 公里', lat: 25.79, lng: 100.18, cat: 'sight' },
            { name: '喜洲古镇', note: '转角楼和喜洲粑粑，田里看苍山', lat: 25.85, lng: 100.13, cat: 'culture' },
            { name: '双廊', note: '东岸看日落，客栈集中在玉几岛', lat: 25.90, lng: 100.19, cat: 'sight' },
            { name: '苍山洗马潭索道', note: '上到 3900 米，天气好能看到洱海全景', lat: 25.68, lng: 100.11, cat: 'sight' },
        ],
        rhythm: [
            { span: 'D1', text: '抵达古城，下午逛人民路，晚上吃一顿酸辣鱼' },
            { span: 'D2', text: '西岸骑行到喜洲，住喜洲或双廊' },
            { span: 'D3', text: '双廊—挖色—小普陀，东岸一圈' },
            { span: 'D4', text: '苍山索道或古城发呆，返程' },
        ],
        tips: '环海西路部分路段禁行机动车，租电动车最方便；紫外线强，帽子必备。',
    },
    {
        id: 'quanzhou',
        name: '泉州',
        en: 'QUANZHOU',
        sub: '古城 · 海丝起点',
        emoji: '🏮',
        theme: 't3',
        topic: 'culture',
        region: '福建',
        days: 3,
        budget: 1800,
        best: '10-4 月',
        seasonText: '秋冬舒适',
        blurb: '半城烟火半城仙，走两步就是一座庙。',
        highlights: ['开元寺的双塔与古榕', '西街的市井与小吃', '蟳埔村的簪花围'],
        pois: [
            { name: '开元寺', note: '东西塔是泉州地标，早上光线好', lat: 24.91, lng: 118.58, cat: 'culture' },
            { name: '西街', note: '面线糊、润饼、四果汤一条街吃过去', lat: 24.91, lng: 118.58, cat: 'food' },
            { name: '清净寺', note: '中国最古老的伊斯兰教寺之一', lat: 24.91, lng: 118.59, cat: 'culture' },
            { name: '洛阳桥', note: '宋代跨海石桥，傍晚退潮时最好看', lat: 24.95, lng: 118.67, cat: 'culture' },
            { name: '蟳埔村', note: '簪花围体验，海边蚵壳厝', lat: 24.87, lng: 118.65, cat: 'culture' },
        ],
        rhythm: [
            { span: 'D1', text: '古城步行：开元寺—西街—清净寺—关岳庙' },
            { span: 'D2', text: '上午蟳埔村，下午洛阳桥，晚上回西街吃夜宵' },
            { span: 'D3', text: '清源山或闽台缘博物馆，午后返程' },
        ],
        tips: '古城景点密集，全程步行 + 短途打车即可；寺庙多，穿着稍注意。',
    },
    {
        id: 'xian',
        name: '西安',
        en: "XI'AN",
        sub: '城墙内外的十三朝',
        emoji: '🏯',
        theme: 't4',
        topic: 'culture',
        region: '陕西',
        days: 4,
        budget: 2400,
        best: '3-5 月 / 9-11 月',
        seasonText: '春秋最佳',
        blurb: '白天看俑，晚上吃肉，历史在脚下叠了十三层。',
        highlights: ['兵马俑一号坑的阵列', '城墙骑行一圈 13.7 公里', '回民街的泡馍与肉夹馍'],
        pois: [
            { name: '秦始皇兵马俑', note: '建议请讲解，先看一号坑', lat: 34.38, lng: 109.27, cat: 'culture' },
            { name: '陕西历史博物馆', note: '需提前预约，重点看唐代展厅', lat: 34.22, lng: 108.95, cat: 'culture' },
            { name: '大雁塔', note: '北广场晚上有音乐喷泉', lat: 34.22, lng: 108.96, cat: 'culture' },
            { name: '西安城墙永宁门', note: '租自行车骑一圈约 2 小时', lat: 34.25, lng: 108.94, cat: 'sight' },
            { name: '回民街', note: '往里走到大皮院，比主街好吃', lat: 34.27, lng: 108.94, cat: 'food' },
        ],
        rhythm: [
            { span: 'D1', text: '抵达，城墙骑行，晚上回民街' },
            { span: 'D2', text: '兵马俑 + 华清宫一整天，晚上看《长恨歌》可选' },
            { span: 'D3', text: '陕历博—大雁塔—大唐不夜城' },
            { span: 'D4', text: '碑林或小雁塔，午后返程' },
        ],
        tips: '兵马俑和陕历博都要提前预约；华山要另加一天，别硬塞。',
    },
    {
        id: 'gannan',
        name: '甘南',
        en: 'GANNAN',
        sub: '拉卜楞 · 扎尕那',
        emoji: '🐎',
        theme: 't2',
        topic: 'quiet',
        region: '甘肃',
        days: 6,
        budget: 3800,
        best: '6-9 月',
        seasonText: '夏季最佳',
        blurb: '草原、寺院和石头城，海拔三千米的安静。',
        highlights: ['拉卜楞寺的转经长廊', '扎尕那的石头山与梯田', '桑科草原的黄昏'],
        pois: [
            { name: '拉卜楞寺', note: '世界最长转经廊，清晨最虔诚', lat: 35.20, lng: 102.51, cat: 'culture' },
            { name: '桑科草原', note: '夏河出发 15 公里，日落很美', lat: 35.10, lng: 102.45, cat: 'sight' },
            { name: '郎木寺', note: '白塔与峡谷，川甘交界的小镇', lat: 34.09, lng: 102.63, cat: 'culture' },
            { name: '扎尕那', note: '住在东哇村，早起看云雾', lat: 34.23, lng: 103.19, cat: 'sight' },
            { name: '黄河九曲第一湾', note: '唐克看日落，需爬栈道', lat: 33.42, lng: 102.48, cat: 'sight' },
        ],
        rhythm: [
            { span: 'D1', text: '兰州集合，傍晚到夏河' },
            { span: 'D2', text: '拉卜楞寺 + 桑科草原' },
            { span: 'D3', text: '夏河—郎木寺，下午逛小镇' },
            { span: 'D4', text: '郎木寺—扎尕那，住景区内' },
            { span: 'D5', text: '扎尕那半天，下午回迭部或合作' },
            { span: 'D6', text: '合作米拉日巴佛阁，返兰州' },
        ],
        tips: '景点之间距离远，包车更省心；寺院内不要大声喧哗，转经按顺时针。',
    },
    {
        id: 'qinghai',
        name: '青海',
        en: 'QINGHAI',
        sub: '青海湖 · 茶卡 · 祁连',
        emoji: '🧂',
        theme: 't5',
        topic: 'nature',
        region: '青海',
        days: 5,
        budget: 3600,
        best: '6-9 月',
        seasonText: '夏季最佳',
        blurb: '湖是蓝的，盐是白的，天空低得像能摸到。',
        highlights: ['青海湖日出的那条金线', '茶卡盐湖的天空之镜', '祁连卓尔山的草原曲线'],
        pois: [
            { name: '塔尔寺', note: '酥油花与堆绣，西宁出发半小时', lat: 36.48, lng: 101.57, cat: 'culture' },
            { name: '青海湖二郎剑', note: '环湖东路一段人少，油菜花 7 月开', lat: 36.60, lng: 100.50, cat: 'sight' },
            { name: '茶卡盐湖', note: '无风时才有倒影，早晚人少', lat: 36.70, lng: 99.09, cat: 'sight' },
            { name: '大柴旦翡翠湖', note: '多种颜色的盐池，需自驾或包车', lat: 37.72, lng: 95.19, cat: 'sight' },
            { name: '祁连卓尔山', note: '对面是牛心山，7 月油菜花海', lat: 38.19, lng: 100.24, cat: 'sight' },
        ],
        rhythm: [
            { span: 'D1', text: '西宁—塔尔寺—青海湖，住黑马河' },
            { span: 'D2', text: '黑马河日出，环湖到茶卡' },
            { span: 'D3', text: '茶卡—大柴旦翡翠湖，住大柴旦' },
            { span: 'D4', text: '大柴旦—祁连，卓尔山看日落' },
            { span: 'D5', text: '祁连回西宁，途经门源' },
        ],
        tips: '大环线每天车程 3-5 小时，别排太满；盐湖反光强，墨镜和防晒都要。',
    },
    {
        id: 'xiamen',
        name: '厦门',
        en: 'XIAMEN',
        sub: '鼓浪屿 · 环岛路',
        emoji: '🌴',
        theme: 't6',
        topic: 'quiet',
        region: '福建',
        days: 3,
        budget: 2200,
        best: '3-5 月 / 10-12 月',
        seasonText: '春秋舒适',
        blurb: '海风、老别墅，和一杯慢慢喝的咖啡。',
        highlights: ['鼓浪屿的巷子与老别墅', '环岛路骑行看海', '沙坡尾的旧渔船'],
        pois: [
            { name: '鼓浪屿', note: '船票需提前买，岛上全靠步行', lat: 24.45, lng: 118.07, cat: 'sight' },
            { name: '日光岩', note: '岛上最高点，能看全岛屋顶', lat: 24.45, lng: 118.07, cat: 'sight' },
            { name: '环岛路', note: '曾厝垵到黄厝一段最舒服', lat: 24.44, lng: 118.13, cat: 'sight' },
            { name: '南普陀寺', note: '紧邻厦大，素饼可以带一盒', lat: 24.44, lng: 118.10, cat: 'culture' },
            { name: '沙坡尾', note: '老避风坞，咖啡馆和小店集中', lat: 24.44, lng: 118.08, cat: 'food' },
        ],
        rhythm: [
            { span: 'D1', text: '抵达，沙坡尾—厦大—南普陀，晚上中山路' },
            { span: 'D2', text: '鼓浪屿一整天，傍晚回本岛' },
            { span: 'D3', text: '环岛路骑行，午后返程' },
        ],
        tips: '鼓浪屿上岛人数限流，票要提前订；岛上没有机动车，行李越少越好。',
    },
    {
        id: 'guilin',
        name: '桂林阳朔',
        en: 'GUILIN',
        sub: '漓江 · 遇龙河',
        emoji: '🎋',
        theme: 't2',
        topic: 'nature',
        region: '广西',
        days: 4,
        budget: 2800,
        best: '4-10 月',
        seasonText: '春夏秋均可',
        blurb: '山是一根一根立起来的，水从中间绕着走。',
        highlights: ['漓江竹筏漂过九马画山', '遇龙河慢漂流一段', '龙脊梯田的层层曲线'],
        pois: [
            { name: '漓江兴坪段', note: '20 元人民币取景地，竹筏约 1.5 小时', lat: 24.94, lng: 110.49, cat: 'sight' },
            { name: '兴坪老寨山', note: '爬 40 分钟看漓江大拐弯，日落最好', lat: 24.93, lng: 110.49, cat: 'sight' },
            { name: '遇龙河', note: '金龙桥到旧县一段最安静', lat: 24.75, lng: 110.42, cat: 'sight' },
            { name: '阳朔西街', note: '晚上热闹，白天适合随便逛', lat: 24.78, lng: 110.49, cat: 'food' },
            { name: '龙脊梯田', note: '平安寨或大寨，5-6 月灌水期最美', lat: 25.75, lng: 110.12, cat: 'sight' },
        ],
        rhythm: [
            { span: 'D1', text: '桂林落地，象鼻山或两江四湖夜景' },
            { span: 'D2', text: '漓江到兴坪，住兴坪或阳朔' },
            { span: 'D3', text: '遇龙河漂流 + 十里画廊骑行' },
            { span: 'D4', text: '龙脊梯田或直接返程' },
        ],
        tips: '龙脊在桂林北面，和阳朔方向相反，时间紧就二选一。',
    },
    {
        id: 'chongqing',
        name: '重庆',
        en: 'CHONGQING',
        sub: '山城 · 火锅',
        emoji: '🌶',
        theme: 't3',
        topic: 'food',
        region: '重庆',
        days: 3,
        budget: 2000,
        best: '3-5 月 / 9-11 月',
        seasonText: '春秋舒适',
        blurb: '一楼是马路，二十楼还是马路。',
        highlights: ['洪崖洞的夜灯', '李子坝轻轨穿楼', '巷子里的老火锅'],
        pois: [
            { name: '洪崖洞', note: '晚上 7 点后亮灯，从千厮门大桥拍', lat: 29.56, lng: 106.58, cat: 'sight' },
            { name: '李子坝轻轨站', note: '观景平台在马路对面', lat: 29.55, lng: 106.53, cat: 'sight' },
            { name: '磁器口古镇', note: '早上人少，麻花要买现炸的', lat: 29.58, lng: 106.45, cat: 'shop' },
            { name: '山城步道', note: '第三步道串起老城墙与吊脚楼', lat: 29.55, lng: 106.57, cat: 'culture' },
            { name: '南山一棵树', note: '看渝中半岛夜景，比江边视角好', lat: 29.55, lng: 106.60, cat: 'sight' },
        ],
        rhythm: [
            { span: 'D1', text: '抵达，解放碑—洪崖洞，晚上火锅' },
            { span: 'D2', text: '李子坝—磁器口—山城步道' },
            { span: 'D3', text: '南山一棵树或动物园，午后返程' },
        ],
        tips: '导航经常失效，认路看楼层和桥；火锅点半份更划算。',
    },
    {
        id: 'harbin',
        name: '哈尔滨',
        en: 'HARBIN',
        sub: '冰雪 · 老道外',
        emoji: '❄️',
        theme: 't5',
        topic: 'snow',
        region: '黑龙江',
        days: 4,
        budget: 3200,
        best: '12-2 月',
        seasonText: '冬季限定',
        blurb: '零下二十度，热气腾腾的糖葫芦和铁锅炖。',
        highlights: ['冰雪大世界的冰建筑', '中央大街的面包石', '索菲亚教堂的雪顶'],
        pois: [
            { name: '中央大街', note: '面包石路，马迭尔冰棍边逛边吃', lat: 45.77, lng: 126.62, cat: 'shop' },
            { name: '圣索菲亚教堂', note: '夜景比白天好，广场可以拍全景', lat: 45.77, lng: 126.62, cat: 'culture' },
            { name: '冰雪大世界', note: '12 月下旬开园，晚场灯光最震撼', lat: 45.78, lng: 126.57, cat: 'sight' },
            { name: '老道外', note: '中华巴洛克街区，早市吃一顿', lat: 45.76, lng: 126.65, cat: 'food' },
            { name: '亚布力滑雪场', note: '哈尔滨东边 2 小时高铁，需单独一天', lat: 44.77, lng: 128.45, cat: 'sight' },
        ],
        rhythm: [
            { span: 'D1', text: '抵达，中央大街—索菲亚教堂夜景' },
            { span: 'D2', text: '老道外早市，下午冰雪大世界' },
            { span: 'D3', text: '亚布力滑雪或雪乡，二选一' },
            { span: 'D4', text: '松花江边走走，返程' },
        ],
        tips: '室外零下 20-30℃，羽绒服 + 雪地靴 + 暖宝宝；手机低温掉电快，贴身放。',
    },
    {
        id: 'dunhuang',
        name: '敦煌',
        en: 'DUNHUANG',
        sub: '莫高窟 · 鸣沙山',
        emoji: '🐫',
        theme: 't4',
        topic: 'culture',
        region: '甘肃',
        days: 3,
        budget: 2600,
        best: '5-10 月',
        seasonText: '夏秋最佳',
        blurb: '沙山会响，壁画在黑暗里亮了一千年。',
        highlights: ['莫高窟的飞天与经变画', '鸣沙山日落与月牙泉', '雅丹的日落戈壁'],
        pois: [
            { name: '莫高窟', note: '需提前在官网预约，按场次进', lat: 40.04, lng: 94.81, cat: 'culture' },
            { name: '鸣沙山月牙泉', note: '傍晚进，爬到沙脊看日落', lat: 40.09, lng: 94.68, cat: 'sight' },
            { name: '敦煌夜市', note: '沙洲夜市，杏皮水和驴肉黄面', lat: 40.14, lng: 94.66, cat: 'food' },
            { name: '雅丹魔鬼城', note: '西线一日游，日落时风蚀地貌最好看', lat: 40.48, lng: 93.10, cat: 'sight' },
            { name: '玉门关', note: '西线顺路，只剩遗址和戈壁', lat: 40.36, lng: 93.87, cat: 'culture' },
        ],
        rhythm: [
            { span: 'D1', text: '抵达，傍晚鸣沙山，晚上沙洲夜市' },
            { span: 'D2', text: '莫高窟半天，下午西千佛洞或休整' },
            { span: 'D3', text: '西线雅丹一日游，晚上返程' },
        ],
        tips: '莫高窟门票要提前抢；沙漠昼夜温差大，风沙天备口罩。',
    },
    {
        id: 'sanya',
        name: '三亚',
        en: 'SANYA',
        sub: '海岛 · 潜水',
        emoji: '🏝',
        theme: 't6',
        topic: 'snow',
        region: '海南',
        days: 5,
        budget: 5200,
        best: '11-4 月',
        seasonText: '冬季最佳',
        blurb: '冬天唯一不需要理由的地方。',
        highlights: ['蜈支洲岛的透明海水', '亚龙湾的细沙', '后海村的日落冲浪'],
        pois: [
            { name: '亚龙湾', note: '沙质最好，酒店区海滩开放', lat: 18.22, lng: 109.63, cat: 'sight' },
            { name: '蜈支洲岛', note: '船票提前订，岛上游玩 4-6 小时', lat: 18.31, lng: 109.76, cat: 'sight' },
            { name: '后海村', note: '冲浪新手村，傍晚氛围好', lat: 18.32, lng: 109.72, cat: 'sight' },
            { name: '南山文化旅游区', note: '海上观音，园区大需坐电瓶车', lat: 18.30, lng: 109.15, cat: 'culture' },
            { name: '天涯海角', note: '老牌景点，傍晚光线适合拍照', lat: 18.30, lng: 109.35, cat: 'sight' },
        ],
        rhythm: [
            { span: 'D1', text: '抵达，亚龙湾住下，海边散步' },
            { span: 'D2', text: '蜈支洲岛一整天' },
            { span: 'D3', text: '后海冲浪或海棠湾免税店' },
            { span: 'D4', text: '南山或天涯海角，下午回市区' },
            { span: 'D5', text: '海边发呆，返程' },
        ],
        tips: '12-2 月是旺季，酒店要早订；海边防晒按小时补涂。',
    },
    {
        id: 'hulunbuir',
        name: '呼伦贝尔',
        en: 'HULUNBUIR',
        sub: '草原 · 边境线',
        emoji: '🌾',
        theme: 't2',
        topic: 'nature',
        region: '内蒙古',
        days: 6,
        budget: 4200,
        best: '6-9 月',
        seasonText: '夏季最佳',
        blurb: '天是一个巨大的盖子，草原一直铺到看不见。',
        highlights: ['莫日格勒河的九曲十八弯', '额尔古纳湿地的日落', '满洲里的夜景'],
        pois: [
            { name: '海拉尔', note: '进出港城市，先吃一顿手把肉', lat: 49.21, lng: 119.77, cat: 'food' },
            { name: '莫日格勒河', note: '金帐汗附近看河湾，日落最好', lat: 49.42, lng: 120.05, cat: 'sight' },
            { name: '额尔古纳湿地', note: '栈道走一圈约 1 小时', lat: 50.18, lng: 120.18, cat: 'sight' },
            { name: '黑山头', note: '骑马和看日落的老地方', lat: 50.03, lng: 119.55, cat: 'sight' },
            { name: '满洲里套娃广场', note: '边境城市夜景，国门可顺路', lat: 49.59, lng: 117.45, cat: 'shop' },
        ],
        rhythm: [
            { span: 'D1', text: '海拉尔落地，市区休整' },
            { span: 'D2', text: '莫日格勒河—额尔古纳，住额尔古纳' },
            { span: 'D3', text: '额尔古纳湿地—黑山头，住蒙古包' },
            { span: 'D4', text: '黑山头—满洲里，晚上看夜景' },
            { span: 'D5', text: '满洲里国门—呼伦湖，回海拉尔' },
            { span: 'D6', text: '返程' },
        ],
        tips: '草原上没有导航信号，包车 + 老司机更稳；夏天蚊虫多，长袖长裤。',
    },
];

const THEME_CLASS = ['t1', 't2', 't3', 't4', 't5', 't6'];

const TOPIC_LABEL = {
    nature: '自然风光',
    culture: '人文历史',
    food: '吃吃喝喝',
    quiet: '小众清静',
    snow: '看雪看海',
};

function topicLabel(key) {
    return TOPIC_LABEL[key] || '精选';
}

function list() {
    return SPOTS.slice();
}

function byTopic(topic) {
    if (!topic || topic === 'all') {
        return SPOTS.slice();
    }
    return SPOTS.filter(function (item) {
        return item.topic === topic;
    });
}

function get(id) {
    const key = String(id || '');
    for (let i = 0; i < SPOTS.length; i++) {
        if (SPOTS[i].id === key) {
            return SPOTS[i];
        }
    }
    return null;
}

// 给页面用的轻量视图模型
function toCard(item) {
    return {
        id: item.id,
        name: item.name,
        en: item.en,
        sub: item.sub,
        emoji: item.emoji,
        theme: item.theme || 't1',
        topic: item.topic,
        topicText: topicLabel(item.topic),
        region: item.region,
        days: item.days,
        budgetText: '¥' + item.budget,
        seasonText: item.seasonText,
        blurb: item.blurb,
    };
}

function cards(topic) {
    return byTopic(topic).map(toCard);
}

function search(keyword) {
    const kw = String(keyword || '').trim().toLowerCase();
    if (!kw) {
        return SPOTS.slice();
    }
    return SPOTS.filter(function (item) {
        const hay = (item.name + ' ' + item.en + ' ' + item.sub + ' ' + item.region + ' ' + item.blurb).toLowerCase();
        return hay.indexOf(kw) > -1;
    });
}

module.exports = {
    TOPICS: TOPICS,
    THEME_CLASS: THEME_CLASS,
    topicLabel: topicLabel,
    list: list,
    cards: cards,
    get: get,
    search: search,
    byTopic: byTopic,
};
