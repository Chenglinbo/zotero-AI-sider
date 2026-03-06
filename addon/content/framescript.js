alert("Gemini Debug [framescript.js]: 脚本已加载！");

function handleFillPrompt(msg) {
    try {
        const text = msg.data.text;
        alert("Gemini Debug [framescript.js]: 收到消息，内容长度: " + text.length);
        // 1. 获取目标 (Gemini 主输入框或备份文本框)
        const selectors = [
            'rich-textarea p',
            '.ql-editor p',
            '.ql-editor',
            'rich-textarea',
            '[contenteditable="true"]',
            'textarea',
            'input[type="text"]'
        ];

        let target = null;
        for (const selector of selectors) {
            target = document.querySelector(selector);
            if (target) break;
        }

        if (!target) return;

        // 2. 强力对焦并模拟点击
        target.focus();

        // 3. 尝试多种注入方式
        if (target.isContentEditable || target.tagName === 'P' || target.classList.contains('ql-editor')) {
            // 清空旧内容 (可选，但通常 Gemini 输入框是空的)
            // target.innerText = ''; 

            // 方式 A: execCommand (最通用，能触发网页内部状态更新)
            document.execCommand('insertText', false, text);

            // 方式 B: Fallback 如果方式 A 失败
            if (!target.textContent.includes(text.substring(0, 3))) {
                target.innerText = text;
            }
        } else {
            // 方式 C: 针对原生 Textarea
            target.value = text;
        }

        // 4. 派发复合事件通知网页端
        // 先触发 input 确保状态变更，再触发 change 和 blur
        ['input', 'change', 'blur'].forEach(name => {
            target.dispatchEvent(new Event(name, { bubbles: true, cancelable: true }));
        });

    } catch (e) { }
}

addMessageListener("ZoteroGemini:FillPrompt", handleFillPrompt);
