// 打包后把“安装引导脚本”复制到安装包旁边。
// 这个脚本会把安装器的 TEMP/TMP 指向可写目录，并在同目录中启动最新版的 NSIS 安装包。
import { copyFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

const source = path.resolve('build', '安装 DDL 管家.cmd')
const targetDirectory = path.resolve('release')
const target = path.join(targetDirectory, '安装 DDL 管家.cmd')

mkdirSync(targetDirectory, { recursive: true })
copyFileSync(source, target)
console.log(`安装引导脚本已复制到：${target}`)
