// 真机测试入口：监听 0.0.0.0，并打印手机能打开的局域网地址。
// 单独一个文件而不是写在 npm script 里：Windows 的 cmd/bash 环境变量写法不一致，
// 这里用 process.env 直接设，省掉 cross-env 这类依赖。
process.env.NODON_HOST = '0.0.0.0';
await import('./serve.mjs');
