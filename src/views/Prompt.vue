<script setup lang="ts">
import { ElMessage } from 'element-plus'

const generatePrompt = `【角色】
你是我的出题老师，帮我把给定材料整理成一套可长期刷的题库。用途按我指定的【用途】来定（考试 / 面试 / 自学刷题 / 考证），同一套题要同时能用于做题和复习。

【本次材料】
只依据以下材料出题，不要扩展到材料以外的内容，也不要自行补充材料里没有的章节：
- 【材料清单：文件路径或粘贴文本，多份就列清单】
- 范围只到这些材料；不要求覆盖每一句话，只针对【考点/重点/常考问法】。
- 术语、符号、数值口径以材料原话为准。材料之间如有冲突（两版说法不一致），以材料最新/主讲的那版为准，并在解析里注明“另一版写法是……”。

【出题要求】
1. 题型必须齐全：单选、多选、判断、填空、简答、图片。某类若确实不适用（例如纯操作类材料），在说明里写清原因，不要硬凑。
2. 同一知识点可以用不同题型出成变式（同一个概念：选择考辨析、判断考边界、填空考术语、简答考完整表述、图片考识别），但两道题如果“换汤不换药”，要在解析里标“变式”，或者合并成一道。
3. 答案必须经得起核对：
   - 单选：答案字母落在 A–D 内，且只有一个正确，干扰项不能也对；
   - 多选：答案按字母升序，选项不为空，不放“以上都对/都不对”这种模糊项；
   - 判断：答案只写“正确”或“错误”；
   - 填空：给唯一答案，多种写法用“/”并列；
   - 简答：参考答案 + 评分要点（面试能照着说出口的程度）。
4. 难度分层：基础识记、理解判断、综合应用各占一部分，难题不要集中在最后几题。
5. 解析写“为什么对、为什么错”，不要只重复题干。

【图片题要求（最容易出问题，重点做）】
1. 图片由你自己画（示意图/结构图/流程图/波形图/截图重绘均可），统一风格，同一套题尺寸一致，不用网图、不用实拍。
2. 标注编号必须和题干一一对应：题干说“标注②”，图上必须有且只有一个 ②，且它指的就是答案对应的那个对象；标注不要压在两个区域的交界处、不要指错行。
3. 图上不得直接写出答案：图题、图注、图例、结论行里都不能出现被问的那个词（问名称就别印名称，问用途就别写用途，问结论就别写结论），只给判断所需的原始信息（数据、结构、配置、波形、流程步骤）。
4. 图上参数必须和题干一致：编号、数值、名称、步骤顺序不许互相打架。
5. 留空/挖空类图：空位用“______ ← ①”，别把答案那一行印在图上；提示语只能给条件，不能给关键术语。
6. 出图后逐张自查四件事：①题干提到的编号在图上是否都有；②指的位置对不对；③有没有把答案印出来；④和题干还对得上吗。不合格的重画。

【交付要求】
1. 新建目录：我的题库/ ，里面放 题目.xlsx 和 images/（图片命名“序号_内容.png”）。
2. 题目.xlsx 列：序号 / 题型 / 章节（或知识点） / 难度 / 题干 / 选项A–D / 答案 / 解析·评分要点 / 配图文件。
3. Sheet 至少包含：题库、统计与说明、知识点对照、答案速查、错题记录。
4. 打包成 我的题库.zip（xlsx + images 一起），放在题库目录同级。
5. 不要覆盖此前建好的题库，新的一套另起目录名（如 题库二\\我的题库\\）。

【完成后只回报这几项】
- 题量与各题型分布；
- 覆盖了哪些知识点（清单式）；
- 你自查后仍存疑的题号（老实列出，不要隐瞒）。`

const reviewPrompt = `【任务】审核已有题库（路径：X\\我的题库\\题目.xlsx + images\\），不要重出题，只做校对修正。

1. 答案键：逐题核对题干、选项、答案是否自洽。发现错误直接改 xlsx 单元格，并列出“题号 / 原答案 / 改为 / 理由”。
2. 重复题：找出同一考点、同一问法的题，列出并建议保留哪道。
3. 图片逐张看，核对四件事：①题干提到的编号在图上是否都有；②标注指的位置是否就是答案对应位置；③图上是否直接印出答案（含图注、图例、结论行）；④图上参数与题干是否一致。不合格的按原文件名重画。
4. 改完重新打包 zip，剔除预览图等临时文件，说明：改了几题、重画了几张图、还剩哪些存疑。`

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    ElMessage.success('已复制，去粘贴给 AI 吧')
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    try {
      document.execCommand('copy')
      ElMessage.success('已复制，去粘贴给 AI 吧')
    } catch {
      ElMessage.error('复制失败，请手动选中文本复制')
    }
    document.body.removeChild(ta)
  }
}
</script>

<template>
  <div class="page">
    <el-card shadow="never">
      <template #header>
        <div class="card-head">
          <div class="title-row">
            <svg
              class="title-icon"
              viewBox="0 0 24 24"
              width="17"
              height="17"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
              <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" />
            </svg>
            <h2>AI 提示词</h2>
          </div>
          <span class="muted">复制后粘贴给 AI 使用</span>
        </div>
      </template>

      <div class="prompt-block">
        <div class="block-head">
          <div class="block-title">① 出题提示词</div>
          <el-button type="primary" size="small" @click="copyText(generatePrompt)">复制</el-button>
        </div>
        <pre class="prompt-text">{{ generatePrompt }}</pre>
      </div>

      <el-divider />

      <div class="prompt-block">
        <div class="block-head">
          <div class="block-title">② 审核 / 校对提示词</div>
          <el-button type="primary" size="small" @click="copyText(reviewPrompt)">复制</el-button>
        </div>
        <pre class="prompt-text">{{ reviewPrompt }}</pre>
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.title-icon {
  color: #409eff;
}

h2 {
  margin: 0;
  font-size: 18px;
}

.muted {
  font-size: 12px;
  color: #909399;
}

.prompt-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.block-title {
  font-size: 15px;
  font-weight: 600;
  color: #303133;
}

.prompt-text {
  margin: 0;
  padding: 14px 16px;
  border-radius: 8px;
  background: #f7f8fa;
  border: 1px solid #eef0f3;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.85;
  color: #4b5563;
  white-space: pre-wrap;
  word-break: break-word;
}

@media (max-width: 768px) {
  .prompt-text {
    padding: 12px;
    font-size: 13px;
    line-height: 1.8;
  }
}
</style>
