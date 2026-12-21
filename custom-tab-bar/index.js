Component({
  data: {
    selected: 0,
    hidden: false,
    list: [
      { pagePath: '/pages/index/index', text: '首页', icon: 'home' },
      { pagePath: '/pages/mine/mine', text: '我的', icon: 'mine' }
    ]
  },

  methods: {
    onSwitch(e) {
      const index = Number(e.currentTarget.dataset.index)
      if (index === this.data.selected) return
      const item = this.data.list[index]
      if (!item) return
      wx.switchTab({
        url: item.pagePath,
        fail: () => {
          wx.reLaunch({ url: item.pagePath })
        }
      })
    }
  }
})
