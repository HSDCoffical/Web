import { getPermalink, getBlogPermalink } from './utils/permalinks';

/**
 * =========================================================
 * Header 主导航
 *
 * groups：
 * 新版电脑 / 平板 / 手机导航使用
 *
 * links：
 * 保留旧版 Astrowind 布局兼容性，
 * 防止 LandingLayout 等旧页面读取 headerData.links。
 * =========================================================
 */

export const headerData = {
  groups: [
    {
      text: '信息板块',
      links: [
        {
          text: '信息中心',
          href: getBlogPermalink(),
        },
        {
          text: '社区中心',
          href: 'https://hono-bbs-9qj.pages.dev',
        },
      ],
    },

    {
      text: '数据板块',
      links: [
        {
          text: '工具中心',
          href: 'https://it-toolbox-19l.pages.dev/',
        },
        {
          text: '下载中心',
          href: getPermalink('/download'),
        },
      ],
    },

    {
      text: '凉宫数据',
      links: [
        {
          text: '人员介绍',
          href: getPermalink('/team'),
        },
        {
          text: '个人中心',
          href: 'https://users-manage-react.pages.dev/account?sessionId=',
        },
        {
          text: '关于我们',
          href: getPermalink('/about'),
        },
      ],
    },
    // ====== 新增的通信中心板块开始 ======
    {
      text: '通信中心',
      links: [
        {
          text: '以太物联',
          href: getPermalink('/iot'),
        },
        {
          text: '世界时间',
          href: getPermalink('/world-time'),
        },
      ],
    },
    // ====== 新增的通信中心板块结束 ======
  ],

  /**
   * =======================================================
   * 兼容旧布局
   *
   * LandingLayout.astro 仍然会读取：
   *
   * headerData.links[2]
   *
   * 因此这里保留旧结构。
   *
   * 新 Header 不使用这个字段。
   * =======================================================
   */

  links: [
    {
      text: '首页',
      href: getPermalink('/'),
    },
    {
      text: '信息中心',
      href: getBlogPermalink(),
    },
    {
      text: '社区中心',
      href: 'https://hono-bbs-9qj.pages.dev',
    },
    {
      text: '工具中心',
      href: 'https://it-toolbox-19l.pages.dev/',
    },
    {
      text: '下载中心',
      href: getPermalink('/download'),
    },
    {
      text: '人员介绍',
      href: getPermalink('/team'),
    },
    {
      text: '个人中心',
      href: 'https://users-manage-react.pages.dev/account?sessionId=',
    },
    {
      text: '关于我们',
      href: getPermalink('/about'),
    },
    // ====== 新增的兼容链接开始 ======
    {
      text: '以太物联',
      href: getPermalink('/iot'),
    },
    {
      text: '世界时间',
      href: getPermalink('/world-time'),
    },
    // ====== 新增的兼容链接结束 ======
  ],
};


/**
 * =========================================================
 * Footer
 * =========================================================
 */

export const footerData = {
  links: [
    {
      title: '产品中心',
      links: [
        {
          text: '开放平台',
          href: '#',
        },
        {
          text: '安全保障',
          href: '#',
        },
      ],
    },

    {
      title: '关于我们',
      links: [
        {
          text: '公司简介',
          href: '/about',
        },
        {
          text: '加入我们',
          href: '#',
        },
        {
          text: '人员介绍',
          href: '/team',
        },
      ],
    },

    {
      title: '联系方式',
      links: [
        {
          text: '邮箱联系',
          href: 'mailto:xuexiang@lianggong.dpdns.org',
        },
      ],
    },
  ],

  secondaryLinks: [
    {
      text: '隐私政策',
      href: getPermalink('/privacy'),
    },
  ],

  socialLinks: [
    {
      ariaLabel: 'GitHub',
      icon: 'tabler:brand-github',
      href: 'https://github.com/HSDCoffical',
    },
  ],

  footNote: `© ${new Date().getFullYear()} 凉宫数据 · 版权所有`,
};

/**
 * =========================================================
 * 控制台侧栏导航（v3 UI）
 *
 * 只新增，不改动上面的 headerData / footerData。
 * 外部链接（社区中心 / 工具中心 / 个人中心）与原来保持一致。
 * =========================================================
 */

export interface ConsoleNavItem {
  text: string;
  href: string;
  icon: string;
  badge?: string;
  external?: boolean;
}

export interface ConsoleNavGroup {
  title: string;
  items: ConsoleNavItem[];
}

export const consoleNav: ConsoleNavGroup[] = [
  {
    title: '控制台',
    items: [{ text: '总览', href: getPermalink('/'), icon: 'grid' }],
  },
  {
    title: 'AI 云平台',
    items: [
      { text: 'AI Network', href: getPermalink('/console/network'), icon: 'network', badge: 'Beta' },
      { text: '模型广场', href: getPermalink('/models'), icon: 'cube' },
      { text: '部署节点', href: getPermalink('/console/nodes'), icon: 'server' },
      { text: '我的模型', href: getPermalink('/console/mymodels'), icon: 'cube' },
    ],
  },
  {
    title: '开发者服务',
    items: [
      { text: 'API 管理', href: getPermalink('/console/api'), icon: 'network' },
      { text: 'API 密钥', href: getPermalink('/console/keys'), icon: 'key' },
      { text: 'API 文档', href: getPermalink('/console/docs'), icon: 'book' },
    ],
  },
  {
    title: 'AI 工作空间',
    items: [
      { text: '在线 AI 聊天', href: getPermalink('/console/chat'), icon: 'chat' },
      { text: '模型对比', href: getPermalink('/console/compare'), icon: 'cube' },
      { text: '文件与知识库', href: getPermalink('/console/knowledge'), icon: 'folder' },
    ],
  },
  {
    title: '信息板块',
    items: [
      { text: '信息中心', href: getBlogPermalink(), icon: 'book' },
      { text: '社区中心', href: 'https://hono-bbs-9qj.pages.dev', icon: 'message', external: true },
    ],
  },
  {
    title: '数据板块',
    items: [
      { text: '工具中心', href: 'https://it-toolbox-19l.pages.dev/', icon: 'tool', external: true },
      { text: '下载中心', href: getPermalink('/download'), icon: 'download' },
    ],
  },
  {
    title: '通信中心',
    items: [
      { text: '以太物联', href: getPermalink('/iot'), icon: 'network' },
      { text: '世界时间', href: getPermalink('/world-time'), icon: 'clock' },
    ],
  },
  {
    title: '凉宫数据',
    items: [
      { text: '人员介绍', href: getPermalink('/team'), icon: 'user' },
      { text: '个人中心', href: 'https://users-manage-react.pages.dev/account?sessionId=', icon: 'user', external: true },
      { text: '关于我们', href: getPermalink('/about'), icon: 'help' },
    ],
  },
];
