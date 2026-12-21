const config = require('../../config')
const util = require('../../utils/util')

Component({
  properties: {
    show: {
      type: Boolean,
      value: false
    },
    confirmText: {
      type: String,
      value: '保存'
    }
  },

  data: {
    avatarUrl: '',
    nickName: '',
    uploading: false,
    error: '',
    kbShift: 0
  },

  observers: {
    show: function (show) {
      if (!show) {
        this.unbindKeyboard()
        if (this.data.kbShift) this.setData({ kbShift: 0 })
        return
      }
      this.bindKeyboard()
      const app = getApp()
      const profile = (app && app.globalData && app.globalData.profile) || {}
      const nickName = profile.nickName || ''
      this.setData({
        avatarUrl: profile.avatarUrl || '',
        nickName: nickName,
        error: ''
      })
    }
  },

  detached() {
    this.unbindKeyboard()
  },

  methods: {
    // 键盘弹起时把卡片往上抬，避免昵称输入框被挡住
    bindKeyboard() {
      if (this._kbHandler || !wx.onKeyboardHeightChange) return
      this._kbHandler = (res) => {
        if (!this.data.show) return
        const kb = Number(res && res.height) || 0
        if (!kb) {
          this.setData({ kbShift: 0 })
          return
        }
        const win = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
        const screenH = Number(win && (win.screenHeight || win.windowHeight)) || 700
        this.setData({ kbShift: Math.min(Math.round(kb * 0.5), Math.round(screenH * 0.3)) })
      }
      wx.onKeyboardHeightChange(this._kbHandler)
    },

    unbindKeyboard() {
      if (this._kbHandler && wx.offKeyboardHeightChange) {
        wx.offKeyboardHeightChange(this._kbHandler)
      }
      this._kbHandler = null
    },

    onClose() {
      if (this.data.uploading) return
      this.triggerEvent('close')
    },

    onChooseAvatar(e) {
      const url = (e.detail && e.detail.avatarUrl) || ''
      if (!url) return
      this.setData({ avatarUrl: url, error: '' })
    },

    onNickInput(e) {
      const value = String((e.detail && e.detail.value) || '').slice(0, config.maxNickName)
      this.setData({ nickName: value, error: '' })
    },

    extOf(path) {
      const match = /\.([a-zA-Z0-9]+)(\?|$)/.exec(String(path || ''))
      if (!match) return 'png'
      const ext = match[1].toLowerCase()
      return ['png', 'jpg', 'jpeg', 'gif', 'webp'].indexOf(ext) > -1 ? ext : 'png'
    },

    uploadAvatar(localPath) {
      const cloudPath =
        'avatars/' +
        Date.now() +
        '-' +
        Math.floor(Math.random() * 1000000) +
        '.' +
        this.extOf(localPath)
      return wx.cloud
        .uploadFile({ cloudPath: cloudPath, filePath: localPath })
        .then((res) => (res && res.fileID) || '')
    },

    onSave() {
      if (this.data.uploading) return

      const nickName = String(this.data.nickName || '').trim()
      if (!nickName) {
        this.setData({ error: '请填写昵称，方便房间里区分成员' })
        return
      }

      const app = getApp()
      const avatarUrl = this.data.avatarUrl
      const needUpload = !!avatarUrl && avatarUrl.indexOf('cloud://') !== 0

      const finish = (finalAvatar) => {
        const profile = { nickName: nickName, avatarUrl: finalAvatar || '' }
        if (app && app.setProfile) {
          app.setProfile(profile)
        } else {
          wx.setStorageSync('sc_profile', profile)
        }
        this.setData({ uploading: false })
        this.triggerEvent('saved', profile)
      }

      if (!needUpload) {
        finish(avatarUrl)
        return
      }

      this.setData({ uploading: true })
      this.uploadAvatar(avatarUrl)
        .then((fileID) => {
          finish(fileID)
        })
        .catch(() => {
          // 头像上传失败不阻断流程，退化为文字头像
          util.toast('头像上传失败，已使用文字头像')
          finish('')
        })
    }
  }
})
