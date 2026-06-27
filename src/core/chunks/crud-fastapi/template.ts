// ════════════════════════════════════════════════════════════
// FastAPI CRUD 模板 — 增删改查接口骨架
// 变量: {{model}} {{fields}} {{path}}
// ════════════════════════════════════════════════════════════
// AI 使用说明：
// - 这是骨架模板，不是最终代码
// - 根据当前项目的技术栈、目录结构、命名风格做定制
// - 变量 {{model}} {{fields}} {{path}} 需替换为实际值
// - 如果项目已有类似实现，参考其风格而非照抄本模板

// === 模型定义 ===
// from pydantic import BaseModel
// from typing import Optional
//
// class {{model}}Base(BaseModel):
//     {{fields}}
//
// class {{model}}Create({{model}}Base):
//     pass
//
// class {{model}}({{model}}Base):
//     id: int
//
//     class Config:
//         from_attributes = True

// === 路由定义 ===
// from fastapi import APIRouter, HTTPException
//
// router = APIRouter(prefix="{{path}}", tags=["{{model}}"])
//
// # 模拟数据存储（实际项目用数据库）
// _db: dict[int, {{model}}] = {}
// _next_id = 1
//
// @router.post("/", response_model={{model}})
// async def create(item: {{model}}Create):
//     global _next_id
//     obj = {{model}}(id=_next_id, **item.dict())
//     _db[_next_id] = obj
//     _next_id += 1
//     return obj
//
// @router.get("/", response_model=list[{{model}}])
// async def list_all():
//     return list(_db.values())
//
// @router.get("/{item_id}", response_model={{model}})
// async def get_one(item_id: int):
//     if item_id not in _db:
//         raise HTTPException(404, "{{model}} not found")
//     return _db[item_id]
//
// @router.put("/{item_id}", response_model={{model}})
// async def update(item_id: int, item: {{model}}Create):
//     if item_id not in _db:
//         raise HTTPException(404, "{{model}} not found")
//     _db[item_id] = {{model}}(id=item_id, **item.dict())
//     return _db[item_id]
//
// @router.delete("/{item_id}")
// async def delete(item_id: int):
//     if item_id not in _db:
//         raise HTTPException(404, "{{model}} not found")
//     del _db[item_id]
//     return {"ok": true}

export const templateMeta = {
  id: 'crud-fastapi',
  language: 'python',
  framework: 'fastapi',
};
