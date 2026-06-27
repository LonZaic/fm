// ════════════════════════════════════════════════════════════
// JWT 认证模块 — 登录注册 + 密码哈希 + token 校验
// 变量: {{secret}} {{expire}}
// ════════════════════════════════════════════════════════════
// AI 使用说明：
// - 根据项目已有认证逻辑做适配，不要照抄
// - 密钥 {{secret}} 应从环境变量读取，不要硬编码
// - 过期时间 {{expire}} 默认 60 分钟

// === 依赖 ===
// pip install pyjwt passlib[bcrypt]

// === 密码哈希 ===
// from passlib.context import CryptContext
//
// pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
//
// def hash_password(password: str) -> str:
//     return pwd_context.hash(password)
//
// def verify_password(plain: str, hashed: str) -> bool:
//     return pwd_context.verify(plain, hashed)

// === JWT 工具 ===
// from datetime import datetime, timedelta, timezone
// import jwt
//
// SECRET_KEY = "{{secret}}"  # 实际从环境变量读
// ALGORITHM = "HS256"
// EXPIRE_MINUTES = {{expire}} or 60
//
// def create_token(data: dict) -> str:
//     to_encode = data.copy()
//     to_encode["exp"] = datetime.now(timezone.utc) + timedelta(minutes=EXPIRE_MINUTES)
//     return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)
//
// def decode_token(token: str) -> dict:
//     try:
//         return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
//     except jwt.PyJWTError:
//         return {}

// === 登录路由 ===
// from fastapi import APIRouter, HTTPException, Depends
// from fastapi.security import OAuth2PasswordBearer
//
// router = APIRouter(prefix="/auth", tags=["auth"])
// oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/login")
//
// @router.post("/login")
// async def login(username: str, password: str):
//     # 实际项目：查数据库验证用户
//     user = verify_user(username, password)
//     if not user:
//         raise HTTPException(401, "用户名或密码错误")
//     token = create_token({"sub": username})
//     return {"access_token": token, "token_type": "bearer"}
//
// async def get_current_user(token: str = Depends(oauth2_scheme)):
//     payload = decode_token(token)
//     if not payload:
//         raise HTTPException(401, "无效 token")
//     return payload.get("sub")

export const templateMeta = {
  id: 'auth-jwt',
  language: 'python',
  framework: 'fastapi',
};
