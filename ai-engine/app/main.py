from fastapi import FastAPI
from pydantic import BaseModel
from app.graph import run_workflow

app = FastAPI(title="NOVA CMS AI Engine")


class WorkflowRequest(BaseModel):
    user_request: str
    task_type: str = "content"


@app.get("/")
def home():
    return {
        "message": "Welcome to NOVA CMS AI Engine",
        "status": "running",
        "docs": "/docs"
    }


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "NOVA AI Engine"
    }


@app.post("/workflow")
def workflow_endpoint(request: WorkflowRequest):
    return run_workflow(
        user_request=request.user_request,
        task_type=request.task_type
    )
