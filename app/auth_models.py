from pydantic import BaseModel, EmailStr, Field
from app.roles import Role

class UserCreate(BaseModel):
    username: str
    email: EmailStr
    password: str = Field(min_length=8)

class UserLogin(BaseModel):
    email: EmailStr
    password: str

class RoleUpdate(BaseModel):
    user_id: str
    role: Role