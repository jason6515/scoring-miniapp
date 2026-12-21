const util = require('../../utils/util')

/**
 * 统一头像：有微信头像用图片，没有则用昵称首字 + 稳定底色。
 * 全站 6 处头像都走这里，尺寸由 size 控制，避免每处各写一遍 image/else 分支。
 */
Component({
  properties: {
    url: { type: String, value: '' },
    name: { type: String, value: '' },
    size: { type: Number, value: 88 },
    color: { type: String, value: '' }
  },

  data: {
    initial: '?',
    bg: '#5F6B4E',
    fontSize: 34
  },

  observers: {
    'name, color, size': function (name, color, size) {
      const text = String(name || '').trim()
      this.setData({
        initial: util.initialOf(text),
        bg: color || util.colorOf(text),
        fontSize: Math.max(Math.round(size * 0.38), 18)
      })
    }
  }
})
