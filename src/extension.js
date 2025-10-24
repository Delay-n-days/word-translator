"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const path = __importStar(require("path"));
const child_process_1 = require("child_process");
let statusBarItem;
let rustProcess = null;
let queryQueue = new Map();
/**
 * 插件激活时调用
 */
function activate(context) {
    console.log('Word Translator (Rust) 插件已激活');
    // 启动 Rust 词典服务
    startRustDictServer(context);
    // 读取配置
    const config = vscode.workspace.getConfiguration('wordTranslator');
    const alignment = config.get('statusBarAlignment', 'right-low');
    let statusAlignment;
    let priority;
    switch (alignment) {
        case 'left':
            statusAlignment = vscode.StatusBarAlignment.Left;
            priority = 100;
            break;
        case 'right-high':
            statusAlignment = vscode.StatusBarAlignment.Right;
            priority = 100;
            break;
        default: // 'right-low'
            statusAlignment = vscode.StatusBarAlignment.Right;
            priority = 1;
    }
    // 创建状态栏项（右对齐，优先级1 - 最靠左）
    statusBarItem = vscode.window.createStatusBarItem(statusAlignment, priority);
    statusBarItem.show();
    context.subscriptions.push(statusBarItem);
    // 监听光标位置变化
    context.subscriptions.push(vscode.window.onDidChangeTextEditorSelection(event => {
        updateTranslation(event.textEditor);
    }));
    // 监听活动编辑器变化
    context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(editor => {
        if (editor) {
            updateTranslation(editor);
        }
    }));
    // 初始翻译
    if (vscode.window.activeTextEditor) {
        updateTranslation(vscode.window.activeTextEditor);
    }
}
/**
 * 启动 Rust 词典服务进程
 */
function startRustDictServer(context) {
    const platform = process.platform;
    const binName = platform === 'win32' ? 'dict-server.exe' : 'dict-server';
    const binPath = path.join(context.extensionPath, 'bin', binName);
    const dictPath = path.join(context.extensionPath, 'dictionary.json');
    console.log(`启动 Rust 服务: ${binPath}`);
    console.log(`词典路径: ${dictPath}`);
    try {
        rustProcess = (0, child_process_1.spawn)(binPath, [dictPath], {
            stdio: ['pipe', 'pipe', 'pipe']
        });
        // 处理标准输出（翻译结果）
        let buffer = '';
        rustProcess.stdout?.on('data', (data) => {
            buffer += data.toString();
            // 按行处理结果
            const lines = buffer.split('\n');
            buffer = lines.pop() || ''; // 保留最后一个不完整的行
            for (const line of lines) {
                handleTranslationResult(line.trim());
            }
        });
        // 处理标准错误（日志）
        rustProcess.stderr?.on('data', (data) => {
            console.log(`[Rust] ${data.toString().trim()}`);
        });
        // 处理进程退出
        rustProcess.on('exit', (code) => {
            console.log(`Rust 服务退出，代码: ${code}`);
            rustProcess = null;
        });
        // 处理错误
        rustProcess.on('error', (err) => {
            vscode.window.showErrorMessage(`启动 Rust 服务失败: ${err.message}`);
            console.error(err);
        });
    }
    catch (error) {
        vscode.window.showErrorMessage(`无法启动 Rust 服务: ${error}`);
        console.error(error);
    }
}
/**
 * 查询单词翻译（异步）
 */
function queryTranslation(word) {
    return new Promise((resolve) => {
        if (!rustProcess || !rustProcess.stdin) {
            resolve('');
            return;
        }
        // 将回调保存到队列
        queryQueue.set(word, resolve);
        // 发送查询请求
        try {
            rustProcess.stdin.write(word + '\n');
        }
        catch (error) {
            console.error('写入 Rust 进程失败:', error);
            queryQueue.delete(word);
            resolve('');
        }
    });
}
/**
 * 处理翻译结果
 */
function handleTranslationResult(result) {
    // 从队列中取出第一个等待的查询
    const entries = Array.from(queryQueue.entries());
    if (entries.length === 0) {
        return;
    }
    const [word, callback] = entries[0];
    queryQueue.delete(word);
    callback(result);
}
/**
 * 更新翻译显示
 */
async function updateTranslation(editor) {
    const selection = editor.selection;
    let wordToTranslate = '';
    if (!selection.isEmpty) {
        // 如果有选中文本，翻译选中内容
        wordToTranslate = editor.document.getText(selection);
    }
    else {
        // 否则翻译光标前的单词
        wordToTranslate = getWordAtCursor(editor);
    }
    // 清理单词（去除标点等）
    wordToTranslate = cleanWord(wordToTranslate);
    if (wordToTranslate) {
        // 显示查询中状态
        statusBarItem.text = `$(sync~spin) 查询中...`;
        // 查询翻译
        const translation = await queryTranslation(wordToTranslate);
        if (translation) {
            // 限制翻译长度，避免占用过多空间
            const maxLength = 50;
            const displayTranslation = translation.length > maxLength
                ? translation.substring(0, maxLength) + '...'
                : translation;
            statusBarItem.text = `$(book) ${wordToTranslate}: ${displayTranslation}`;
            statusBarItem.tooltip = `完整翻译: ${wordToTranslate} → ${translation}`;
        }
        else {
            statusBarItem.text = `$(book) ${wordToTranslate}: (未找到)`;
            statusBarItem.tooltip = '词典中未找到该单词';
        }
    }
    else {
        statusBarItem.text = '$(book) 词典翻译';
        statusBarItem.tooltip = '移动光标或选择单词以查看翻译';
    }
}
/**
 * 获取光标处的单词
 */
function getWordAtCursor(editor) {
    const position = editor.selection.active;
    const line = editor.document.lineAt(position.line);
    const text = line.text;
    let start = position.character;
    let end = position.character;
    // 向前查找单词边界
    while (start > 0 && /[a-zA-Z]/.test(text[start - 1])) {
        start--;
    }
    // 向后查找单词边界
    while (end < text.length && /[a-zA-Z]/.test(text[end])) {
        end++;
    }
    return text.substring(start, end);
}
/**
 * 清理单词（去除标点、特殊字符）
 */
function cleanWord(word) {
    return word.replace(/[^a-zA-Z]/g, '').trim();
}
/**
 * 插件停用时调用
 */
function deactivate() {
    console.log('Word Translator 插件已停用');
    // 关闭 Rust 进程
    if (rustProcess) {
        try {
            rustProcess.stdin?.write('EXIT\n');
            rustProcess.kill();
        }
        catch (error) {
            console.error('关闭 Rust 进程失败:', error);
        }
    }
}
//# sourceMappingURL=extension.js.map