import { createApp } from 'vue'
import 'vditor/dist/index.css'
import './styles.css'
import App from './App.vue'
import { boot, toast } from './state'

const app = createApp(App)
app.config.errorHandler = (err) => {
  console.error(err)
  toast('出错了：' + ((err as Error)?.message || err))
}
app.mount('#app')

boot().catch((e) => {
  console.error(e)
  toast('启动失败：' + (e?.message || e))
})
