pipeline {
    agent any

    environment {
        APP_DIR = "/var/www/SMarketing/SMarketing_backend"
    }

    stages {

        stage('Prepare Production Directory') {
            steps {
                sh '''
                    set -e

                    echo "======================================"
                    echo "PREPARING PRODUCTION DIRECTORY"
                    echo "======================================"

                    mkdir -p "$APP_DIR"

                    echo "Jenkins workspace:"
                    pwd

                    echo "Workspace commit:"
                    git rev-parse HEAD

                    echo "Production directory:"
                    ls -la "$APP_DIR"
                '''
            }
        }

        stage('Save Current Version') {
            steps {
                sh '''
                    set -e

                    echo "======================================"
                    echo "SAVING CURRENT DEPLOYMENT"
                    echo "======================================"

                    if [ -d "$APP_DIR/.git" ]; then

                        cd "$APP_DIR"

                        CURRENT_COMMIT=$(git rev-parse HEAD)

                        echo "Currently deployed commit:"
                        echo "$CURRENT_COMMIT"

                        echo "$CURRENT_COMMIT" > .last_deployed_commit

                    else

                        echo "No previous deployment found."

                    fi
                '''
            }
        }

        stage('Deploy Application Code') {
            steps {
                sh '''
                    set -e

                    echo "======================================"
                    echo "COPYING APPLICATION TO PRODUCTION"
                    echo "======================================"

                    echo "Removing old application files..."

                    find "$APP_DIR" -mindepth 1 -maxdepth 1 \
                        ! -name ".last_deployed_commit" \
                        -exec rm -rf {} +

                    echo "Copying Jenkins checkout..."

                    cp -a "$WORKSPACE"/. "$APP_DIR"/

                    echo "Application copied."

                    cd "$APP_DIR"

                    echo "Deployed commit:"
                    git rev-parse HEAD
                '''
            }
        }

        stage('Build Docker Containers') {
            steps {
                sh '''
                    set -e

                    echo "======================================"
                    echo "BUILDING DOCKER CONTAINERS"
                    echo "======================================"

                    cd "$APP_DIR"

                    docker compose build
                '''
            }
        }

        stage('Deploy Production') {
            steps {
                sh '''
                    set -e

                    echo "======================================"
                    echo "STARTING PRODUCTION"
                    echo "======================================"

                    cd "$APP_DIR"

                    docker compose up -d

                    echo ""
                    echo "Production containers:"
                    docker compose ps
                '''
            }
        }

        stage('Verify Deployment') {
            steps {
                sh '''
                    set -e

                    echo "======================================"
                    echo "VERIFYING DEPLOYMENT"
                    echo "======================================"

                    cd "$APP_DIR"

                    docker compose ps

                    echo ""
                    echo "All Docker containers:"
                    docker ps

                    echo ""
                    echo "Deployment verification completed."
                '''
            }
        }
    }

    post {

        success {
            echo "======================================"
            echo "DEPLOYMENT SUCCESSFUL 🚀"
            echo "======================================"
        }

        failure {
            echo "======================================"
            echo "DEPLOYMENT FAILED ❌"
            echo "======================================"

            sh '''
                set +e

                if [ -f "$APP_DIR/.last_deployed_commit" ]; then

                    PREVIOUS_COMMIT=$(cat "$APP_DIR/.last_deployed_commit")

                    echo "======================================"
                    echo "ROLLBACK"
                    echo "======================================"

                    echo "Previous deployed commit:"
                    echo "$PREVIOUS_COMMIT"

                    cd "$APP_DIR"

                    if git cat-file -e "$PREVIOUS_COMMIT^{commit}" 2>/dev/null; then

                        git reset --hard "$PREVIOUS_COMMIT"

                        echo "Rebuilding previous version..."

                        docker compose build

                        echo "Starting previous version..."

                        docker compose up -d

                        echo ""
                        echo "Rollback completed."

                        docker compose ps

                    else

                        echo "Previous commit is not available."
                        echo "Rollback skipped."

                    fi

                else

                    echo "No previous deployment commit found."
                    echo "Rollback skipped."

                fi
            '''

            echo "Production deployment failed."
        }
    }
}