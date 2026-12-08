import { onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * 简单的移动端断点判断（与 CSS 的 768px 保持一致）。
 * 用于需要"换结构"而不是"换样式"的地方，比如 el-descriptions 的列数。
 */
export function useIsMobile(maxWidth = 768) {
  const isMobile = ref(false)
  let mql: MediaQueryList | null = null

  const update = () => {
    if (mql) isMobile.value = mql.matches
  }

  onMounted(() => {
    mql = window.matchMedia(`(max-width: ${maxWidth}px)`)
    update()
    mql.addEventListener('change', update)
  })

  onBeforeUnmount(() => {
    mql?.removeEventListener('change', update)
  })

  return isMobile
}
