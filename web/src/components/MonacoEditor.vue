<template>
  <div class="monaco-editor-outer" :class="{ fullscreen: isFullscreen }">
    <div class="monaco-editor-wrapper" ref="container" :style="{ height: isFullscreen ? '100vh' : height }" />
    <button
      v-if="fullscreen"
      class="fullscreen-btn"
      :title="isFullscreen ? '退出全屏' : '全屏编辑'"
      @click.stop="toggleFullscreen"
    >
      {{ isFullscreen ? '✕' : '⛶' }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import * as monaco from 'monaco-editor'
import 'monaco-editor/esm/vs/language/typescript/monaco.contribution'
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker'

if (!self.MonacoEnvironment) {
  self.MonacoEnvironment = {
    getWorker: (_, label) => {
      if (label === 'typescript' || label === 'javascript') return new tsWorker()
      return new editorWorker()
    },
  }
}

// JavaScript ES6+ 语法提醒：开启语义/语法诊断 + ES2015 target + 自动补全
// monaco.languages.typescript 运行时由 monaco.contribution 注册，类型标 deprecated 故断言为 any
const ts = (monaco.languages as any).typescript
ts.javascriptDefaults.setCompilerOptions({
  target: ts.ScriptTarget.ES2015,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.NodeJs,
  allowNonTsExtensions: true,
  noEmit: true,
})
ts.javascriptDefaults.setDiagnosticsOptions({
  noSemanticValidation: false,
  noSyntaxValidation: false,
  diagnosticCodesToIgnore: [1108],  // TS1108: return outside function body
})

// 注册运行时全局变量，避免编辑器报 "url / match 未定义"
ts.javascriptDefaults.addExtraLib(
  `declare var url: string;\ndeclare var match: RegExpMatchArray | null;`,
  'filename:///global.d.ts'
)

// 注册 regex 自定义语言
monaco.languages.register({ id: 'regex' })
monaco.languages.setMonarchTokensProvider('regex', {
  tokenizer: {
    root: [
      [/\^/, 'anchor'],
      [/\$/, 'anchor'],
      [/\\[dDwWsSbBrRtnvf0xu]/, 'escape-char'],
      [/\\[bBAZ]/, 'anchor'],
      [/\\./, 'escape'],
      [/\./, 'quantifier'],
      [/\*|\+|\?|\{[^}]*\}/, 'quantifier'],
      [/\[\]/, 'bracket'],
      [/\(\)/, 'bracket'],
      [/\|/, 'operator'],
      [/[-]/, 'operator'],
      [/\d/, 'number'],
      [/[a-zA-Z_0-9:/-]+/, 'string'],
      [/[^\s]/, 'default'],
    ],
  },
})
monaco.editor.defineTheme('regex-theme', {
  base: 'vs',
  inherit: true,
  rules: [
    { token: 'anchor', foreground: 'D73A49', fontStyle: 'bold' },
    { token: 'escape-char', foreground: '22863A' },
    { token: 'escape', foreground: '6F42C1' },
    { token: 'quantifier', foreground: 'D73A49', fontStyle: 'bold' },
    { token: 'bracket', foreground: '032F62' },
    { token: 'operator', foreground: 'D73A49' },
    { token: 'number', foreground: '005CC5' },
    { token: 'string', foreground: '24292E' },
  ],
  colors: {},
})

function resolveTheme(lang: string) {
  if (lang === 'regex') return 'regex-theme'
  return 'vs'
}

const props = withDefaults(defineProps<{
  value: string
  language?: string
  height?: string
  compact?: boolean
  readOnly?: boolean
  fullscreen?: boolean
  options?: Record<string, any>
}>(), {
  language: 'plaintext',
  height: '140px',
  compact: true,
  readOnly: false,
  fullscreen: true,
  options: () => ({}),
})

const emit = defineEmits<{
  'update:value': [value: string]
}>()

const container = ref<HTMLElement>()
let editor: monaco.editor.IStandaloneCodeEditor | null = null
let initTimer: ReturnType<typeof setTimeout> | null = null
const isFullscreen = ref(false)

function init() {
  if (!container.value || editor) return
  const rect = container.value.getBoundingClientRect()
  if (rect.height === 0) {
    initTimer = setTimeout(init, 100)
    return
  }
  editor = monaco.editor.create(container.value, {
    value: props.value,
    language: props.language,
    theme: resolveTheme(props.language),
    readOnly: props.readOnly,
    minimap: { enabled: false },
    lineNumbers: props.compact ? 'off' : 'on',
    folding: !props.compact,
    fontSize: 13,
    wordWrap: 'on',
    renderLineHighlight: 'none',
    scrollBeyondLastLine: false,
    automaticLayout: true,
    padding: { top: 8, bottom: 8 },
    fontFamily: '"JetBrains Mono", "Fira Code", monospace',
    ...props.options,
  })
  editor.onDidChangeModelContent(() => {
    emit('update:value', editor!.getValue())
  })
  // ESC 退出全屏
  editor.onKeyDown((e) => {
    if (e.keyCode === monaco.KeyCode.Escape && isFullscreen.value) {
      isFullscreen.value = false
      e.preventDefault()
    }
  })
}

function toggleFullscreen() {
  isFullscreen.value = !isFullscreen.value
  nextTick(() => {
    editor?.layout()
  })
}

watch(container, async (el) => {
  if (el) {
    await nextTick()
    initTimer = setTimeout(init, 100)
  }
})

watch(() => props.value, (val) => {
  if (editor && val !== editor.getValue()) {
    editor.setValue(val)
  }
})

onMounted(() => {
  nextTick(() => { initTimer = setTimeout(init, 100) })
})

onBeforeUnmount(() => {
  if (initTimer) clearTimeout(initTimer)
  editor?.dispose()
  editor = null
})
</script>

<style scoped>
.monaco-editor-outer {
  position: relative;
  width: 100%;
}
.monaco-editor-outer.fullscreen {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: #fff;
  padding: 40px 48px 24px;
  box-sizing: border-box;
}
.monaco-editor-wrapper {
  width: 100%;
  overflow: hidden;
}
.fullscreen-btn {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 10000;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: rgba(255,255,255,0.9);
  color: #475569;
  font-size: 14px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 1px 4px rgba(0,0,0,0.12);
  transition: opacity 0.15s ease;
  opacity: 0;
  pointer-events: none;
}
.monaco-editor-outer:hover .fullscreen-btn,
.monaco-editor-outer.fullscreen .fullscreen-btn {
  opacity: 1;
  pointer-events: auto;
}
</style>
