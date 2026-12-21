const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

/**
 * login：返回当前用户的 openid
 * 说明：小程序端无法直接获取 openid，必须经由云函数获取，这是标准做法。
 */
exports.main = async () => {
  const wxContext = cloud.getWXContext()
  if (!wxContext.OPENID) {
    return { success: false, code: 'NO_OPENID', message: '未获取到用户身份，请重新进入小程序' }
  }
  return {
    success: true,
    data: {
      openid: wxContext.OPENID,
      appid: wxContext.APPID
    }
  }
}
