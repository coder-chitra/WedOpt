# Container image for the solver Lambdas (OR-Tools is too big for a zip package).
FROM public.ecr.aws/lambda/python:3.12
COPY requirements-solver.txt .
RUN pip install --no-cache-dir -r requirements-solver.txt
COPY solver.py plans_api.py handlers.py ./
CMD ["handlers.api"]
