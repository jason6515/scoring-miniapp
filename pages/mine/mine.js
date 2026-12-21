const app = getApp()
const api = require('../../utils/api')
const util = require('../../utils/util')

Page({
  data: {
    profileShow: false,
    hasProfile: false,
    nickName: '未设置',
    avatarUrl: '',

    stats: { total: 0, live: 0, closed: 0, created: 0 },

    version: '1.0.0'
  },

  onShow() {
    this.syncTabBar()
    this.setTabBar(!this.data.profileShow)
    this.refreshProfile()
    this.loadStats()
  },

  onHide() {
    this.setTabBar(true)
  },

  onPullDownRefresh() {
    this.refreshProfile()
    this.loadStats(() => wx.stopPullDownRefresh())
  },

  syncTabBar() {
    if (typeof this.getTabBar === 'function') {
      const bar = this.getTabBar()
      if (bar) bar.setData({ selected: 1 })
    }
  },

  // 资料弹层要盖住底部导航，先把导航收起来
  setTabBar(visible) {
    if (typeof this.getTabBar !== 'function') return
    const bar = this.getTabBar()
    if (bar) bar.setData({ hidden: !visible })
  },

  refreshProfile() {
    const profile = app.globalData.profile || wx.getStorageSync('sc_profile') || null
    const hasProfile = !!(profile && profile.nickName)
    this.setData({
      hasProfile: hasProfile,
      nickName: hasProfile ? profile.nickName : '未设置',
      avatarUrl: hasProfile ? profile.avatarUrl || '' : ''
    })
  },

  loadStats(done) {
    app
      .ensureOpenid()
      .then((openid) => {
        return api.myRooms().then((res) => {
          const list = res.list || []
          const total = list.length
          let live = 0
          let created = 0
          list.forEach((item) => {
            const room = item.room || {}
            if ((room.status || 0) === 0) live++
            if (room.creatorOpenid === openid) created++
          })
          this.setData({
            stats: { total: total, live: live, closed: total - live, created: created }
          })
          if (done) done()
        })
      })
      .catch(() => {
        if (done) done()
      })
  },

  onEditProfile() {
    this.setTabBar(false)
    this.setData({ profileShow: true })
  },

  onProfileClose() {
    this.setTabBar(true)
    this.setData({ profileShow: false })
  },

  onProfileSaved(e) {
    const profile = (e && e.detail) || {}
    this.setTabBar(true)
    this.setData({ profileShow: false })
    this.refreshProfile()

    api
      .updateProfile({
        nickName: profile.nickName,
        avatarUrl: profile.avatarUrl || ''
      })
      .then((res) => {
        if (res.error) {
          util.toast('资料已保存，房间内同步失败')
          return
        }
        const updated = (res.data && res.data.updated) || 0
        util.toast(updated > 0 ? '已更新，同步 ' + updated + ' 个房间' : '资料已更新')
      })
  },

  onGoRooms() {
    wx.switchTab({
      url: '/pages/index/index',
      fail: () => wx.reLaunch({ url: '/pages/index/index' })
    })
  },

  onGoHelp() {
    wx.navigateTo({ url: '/pages/help/help' })
  },

  onGoPrivacy() {
    wx.navigateTo({ url: '/pages/privacy/privacy' })
  }
})
