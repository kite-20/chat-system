-- 测试使用独立库，不清空开发库。此文件仅在新数据卷初始化时运行。
CREATE DATABASE IF NOT EXISTS chat_stage1_test CHARACTER SET utf8mb4;
GRANT ALL PRIVILEGES ON chat_stage1_test.* TO 'chat_app'@'%';
