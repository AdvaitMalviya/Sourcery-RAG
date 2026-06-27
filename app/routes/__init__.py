# app/routes/__init__.py
from fastapi import APIRouter
from app.routes.auth import router as auth_router
from app.routes.chat import router as chat_router
from app.routes.documents import router as documents_router
from app.routes.groups import router as groups_router
from app.routes.feedback import router as feedback_router
from app.routes.analytics import router as analytics_router

api_router = APIRouter()
api_router.include_router(auth_router)
api_router.include_router(chat_router)
api_router.include_router(documents_router)
api_router.include_router(groups_router)
api_router.include_router(feedback_router)
api_router.include_router(analytics_router)